// Higher-level jobs shared by routes and cron.

const util = require(`${__hooks}/lib/util.js`);

// A slow or unreachable SimpleFIN isn't a broken bank: keep the connection as it was, try again
// after 15 minutes and then an hour, and only call it a problem once a day has gone by without a
// good sync. Nothing is missed meanwhile, since every sync re-reads the last 10 days.
// Anything else (access denied, payment due) needs the person, so it's reported straight away.
const RETRY_MIN = [15, 60];
const GRACE_MS = 24 * 3600000;
const retryKey = (conn) => "syncretry:" + conn.id;

// Records a failed sync. Returns { msg, alarm }: what to show, and whether it's worth an email.
function noteFailure(app, conn, err) {
  let msg = util.errMsg(err);
  let alarm = true;
  if (require(`${__hooks}/lib/simplefin.js`).isTemporary(msg)) {
    app.logger().warn("bank sync: SimpleFIN unavailable", "connection", conn.id, "error", msg);
    const last = conn.getDateTime("last_sync");
    const since = (last.isZero() ? conn.getDateTime("created") : last).unix() * 1000;
    alarm = Date.now() - since > GRACE_MS;
    msg = "SimpleFIN didn't respond this time. Keel will try again on its own, and nothing will be missed.";
    if (alarm) msg = "SimpleFIN hasn't responded for over a day, so balances and transactions may be out of date. Keel keeps trying.";
    const tries = Number(app.store().get(retryKey(conn) + ":n")) || 0;
    if (tries < RETRY_MIN.length) {
      app.store().set(retryKey(conn), Date.now() + RETRY_MIN[tries] * 60000);
      app.store().set(retryKey(conn) + ":n", tries + 1);
    } else clearRetry(app, conn); // the next scheduled sync starts over
  } else clearRetry(app, conn);
  if (alarm) conn.set("status", "error");
  conn.set("last_error", msg);
  try { app.save(conn); } catch (_) {}
  return { msg, alarm };
}
function clearRetry(app, conn) {
  app.store().remove(retryKey(conn));
  app.store().remove(retryKey(conn) + ":n");
}

// Runs every few minutes: syncs only the connections whose retry is due.
function retryDue(app) {
  const users = {};
  for (const c of app.findAllRecords("bank_connections")) {
    const at = Number(app.store().get(retryKey(c))) || 0;
    if (!at || at > Date.now()) continue;
    app.store().remove(retryKey(c)); // so a slow retry isn't started twice
    (users[c.getString("user")] = users[c.getString("user")] || []).push(c);
  }
  for (const id in users) {
    try { syncUser(app, id, { conns: users[id], timeout: 180 }); }
    catch (err) { app.logger().error("bank sync retry failed", "user", id, "error", util.errMsg(err)); }
  }
}

// opts.conns: only these connections. opts.timeout: seconds to wait for SimpleFIN (scheduled syncs
// can wait longer than someone watching the page).
function syncUser(app, userId, opts) {
  opts = opts || {};
  const simplefin = require(`${__hooks}/lib/simplefin.js`);
  const notify = require(`${__hooks}/lib/notify.js`);
  const user = app.findRecordById("users", userId);
  const conns = opts.conns || app.findRecordsByFilter("bank_connections", "user = {:u}", "", 0, 0, { u: userId });
  const summary = { connections: conns.length, accounts: 0, new_transactions: 0, errors: [] };
  let created = [];
  for (const conn of conns) {
    try {
      const res = simplefin.syncConnection(app, conn, opts.timeout);
      clearRetry(app, conn);
      summary.accounts += res.accounts;
      created = created.concat(res.newTransactions);
      if (res.errors.length) summary.errors.push(conn.getString("name") + ": " + res.errors.join("; "));
    } catch (err) {
      const { msg, alarm } = noteFailure(app, conn, err);
      summary.errors.push((conn.getString("name") || "bank") + ": " + msg);
      if (alarm) try { notify.syncFailed(app, user, conn, msg); } catch (e2) { app.logger().error("sync failure email", "error", util.errMsg(e2)); }
    }
  }
  summary.new_transactions = created.length;
  afterNewTransactions(app, user, created);
  return summary;
}

// Sync a single connection right after it's added (doesn't spend other connections' quota).
function syncConnection(app, conn) {
  const provider = require(`${__hooks}/lib/simplefin.js`);
  const user = app.findRecordById("users", conn.getString("user"));
  try {
    const res = provider.syncConnection(app, conn);
    afterNewTransactions(app, user, res.newTransactions);
    return { connections: 1, accounts: res.accounts, new_transactions: res.newTransactions.length, errors: res.errors };
  } catch (err) {
    return { connections: 1, accounts: 0, new_transactions: 0, errors: [noteFailure(app, conn, err).msg] };
  }
}

// `user` owns the data. Its bookkeeping runs once; the emails go to everyone in the household,
// each by their own preferences.
function afterNewTransactions(app, user, created) {
  const notify = require(`${__hooks}/lib/notify.js`);
  const household = require(`${__hooks}/lib/household.js`);
  if (user.getString("household")) user = app.findRecordById("users", user.getString("household"));
  try { require(`${__hooks}/lib/networth.js`).snapshot(app, user.id); } catch (err) { app.logger().error("net worth snapshot", "error", util.errMsg(err)); }
  // every sync, not just ones with new transactions: a recategorized deposit or a bill that
  // went quiet changes the picture too
  try { require(`${__hooks}/lib/recurring.js`).detect(app, user.id); } catch (err) { app.logger().error("recurring detect", "error", util.errMsg(err)); }
  const alerts = require(`${__hooks}/lib/alerts.js`);
  for (const r of household.recipients(app, user)) {
    try { notify.largeTransactions(app, r, created); } catch (err) { app.logger().error("large txn email", "error", util.errMsg(err)); }
    try { alerts.duplicates(app, r, created); } catch (err) { app.logger().error("duplicate charge email", "error", util.errMsg(err)); }
    try { alerts.paychecks(app, r, created); } catch (err) { app.logger().error("paycheck email", "error", util.errMsg(err)); }
    try { notify.checkBudgets(app, r); } catch (err) { app.logger().error("budget alert email", "error", util.errMsg(err)); }
  }
}

function eachUser(app, fn) {
  for (const u of app.findAllRecords("users")) {
    try { fn(u); } catch (err) { app.logger().error("job failed", "user", u.id, "error", util.errMsg(err)); }
  }
}

function syncAll(app) {
  const ids = {};
  for (const c of app.findAllRecords("bank_connections")) ids[c.getString("user")] = true;
  for (const id in ids) {
    try {
      const s = syncUser(app, id, { timeout: 180 });
      app.logger().info("bank sync", "user", id, "new", s.new_transactions, "errors", s.errors.length);
    } catch (err) {
      app.logger().error("bank sync failed", "user", id, "error", util.errMsg(err));
    }
  }
}

function alertsAll(app) {
  const notify = require(`${__hooks}/lib/notify.js`);
  eachUser(app, (u) => notify.checkBudgets(app, u));
}

function digestAll(app) {
  const notify = require(`${__hooks}/lib/notify.js`);
  eachUser(app, (u) => { if (u.getBool("weekly_digest") && u.getString("email")) notify.digest(app, u); });
}

// Daily: net worth snapshot, "bill due soon", price increase and renewal emails, and on the 1st the monthly report.
function dailyAll(app) {
  const notify = require(`${__hooks}/lib/notify.js`);
  const networth = require(`${__hooks}/lib/networth.js`);
  eachUser(app, (u) => {
    // a household member's data is the owner's, which gets its own snapshot
    if (!u.getString("household")) networth.snapshot(app, u.id);
    notify.billReminders(app, u);
    try { require(`${__hooks}/lib/forecast.js`).lowBalanceAlert(app, u); } catch (err) { app.logger().error("cash forecast alert", "error", util.errMsg(err)); }
    const alerts = require(`${__hooks}/lib/alerts.js`);
    try { alerts.priceIncreases(app, u); } catch (err) { app.logger().error("price increase email", "error", util.errMsg(err)); }
    try { alerts.renewals(app, u); } catch (err) { app.logger().error("renewal email", "error", util.errMsg(err)); }
    try { require(`${__hooks}/lib/reports.js`).monthlyEmail(app, u); } catch (err) { app.logger().error("monthly report email", "error", util.errMsg(err)); }
  });
}

module.exports = { retryDue, syncConnection, syncUser, syncAll, alertsAll, digestAll, dailyAll, afterNewTransactions };
