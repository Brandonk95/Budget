// Changes AI agents suggest, waiting for a person to approve them in Keel.
// An agent can only suggest when its maker turned on "Can suggest changes" for it, and nothing
// is changed until someone in the household approves. Each suggestion is checked when it's made
// (so the agent gets a useful error) and again when it's approved (things may have changed since).

const util = require(`${__hooks}/lib/util.js`);

const KINDS = ["needs", "wants", "savings", "income", "transfer"];
const MAX_PENDING = 50;
const AUTO_PER_DAY = 25; // past this, an agent's auto-approved changes wait for a person again
const AUTO_KEY = { create_category: "auto_categories", set_category_budget: "auto_budgets", recategorize_transaction: "auto_recategorize", create_rule: "auto_rules", create_bill: "auto_bills", create_goal: "auto_goals", set_budget_settings: "auto_settings" };
const CONFIRM_KEY = { create_category: "confirm_categories", set_category_budget: "confirm_budgets", recategorize_transaction: "confirm_recategorize", create_rule: "confirm_rules", create_bill: "confirm_bills", create_goal: "confirm_goals", set_budget_settings: "confirm_settings" };
// agent argument -> household setting on the owner's user record
const SETTINGS = [
  ["monthly_budget", "budget_total", "Monthly spending budget", "off"],
  ["expected_income", "income_override", "Expected income", "automatic"],
  ["low_balance_warning", "cash_floor", "Low-balance warning", "off"],
];
const BILL_KINDS = ["bill", "subscription", "income"];
const FREQUENCIES = ["weekly", "biweekly", "monthly", "quarterly", "yearly"];
const DAY_MS = 86400000;
const todayDay = () => new Date().toISOString().slice(0, 10);
// a YYYY-MM-DD within [-minDays, +maxDays] of today
function dayArg(v, what, minDays, maxDays) {
  const s = String(v || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + "T12:00:00Z"))) throw new Error(`${what} must be a date like 2027-01-15.`);
  const diff = Math.round((Date.parse(s + "T12:00:00Z") - Date.parse(todayDay() + "T12:00:00Z")) / DAY_MS);
  if (diff < -minDays || diff > maxDays) throw new Error(`${what} must be between ${minDays ? minDays + " days ago" : "today"} and ${Math.round(maxDays / 365)} year${maxDays > 400 ? "s" : ""} from now.`);
  return s;
}
const positive = (v, what) => { const n = amount(v, what); if (!(n > 0)) throw new Error(`${what} must be more than 0.`); return n; };
const EXPIRE_DAYS = 14;
const stamp = (ms) => new Date(ms).toISOString().replace("T", " ");

function categories(app, uid) {
  return app.findRecordsByFilter("categories", "user = {:u}", "name", 0, 0, { u: uid });
}
function categoryByName(app, uid, name) {
  const want = String(name || "").trim().toLowerCase();
  if (!want) throw new Error("Say which category.");
  const all = categories(app, uid);
  const hit = all.find((c) => !c.getBool("archived") && c.getString("name").toLowerCase() === want) || all.find((c) => c.getString("name").toLowerCase() === want);
  if (!hit) throw new Error(`No category named "${name}". Categories: ${all.filter((c) => !c.getBool("archived")).map((c) => c.getString("name")).join(", ")}`);
  return hit;
}
const money = (n) => util.money(n);
const amount = (v, what) => {
  const n = Number(v);
  if (!isFinite(n) || n < 0 || n > 1000000) throw new Error(`${what} must be a number from 0 to 1,000,000.`);
  return util.round2(n);
};
const cleanText = (s, max) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

// action -> { check(app, uid, args) -> { args, summary }, apply(app, uid, args) -> result text }
const ACTIONS = {
  create_category: {
    check(app, uid, a) {
      const name = cleanText(a.name, 60);
      if (name.length < 2) throw new Error("A category name needs at least 2 characters.");
      if (categories(app, uid).some((c) => !c.getBool("archived") && c.getString("name").toLowerCase() === name.toLowerCase())) throw new Error(`There's already a category named "${name}".`);
      const kind = String(a.kind || "wants").toLowerCase();
      if (KINDS.indexOf(kind) < 0) throw new Error("kind must be one of: " + KINDS.join(", "));
      const budget = a.budget == null ? 0 : amount(a.budget, "budget");
      return { args: { name, kind, budget }, summary: `New category “${name}” (${kind})${budget ? `, budget ${money(budget)} a month` : ""}` };
    },
    apply(app, uid, a) {
      const c = new Record(app.findCollectionByNameOrId("categories"));
      c.set("user", uid); c.set("name", a.name); c.set("kind", a.kind); c.set("budget", a.budget); c.set("archived", false);
      app.save(c);
      return `Added “${a.name}”.`;
    },
  },
  set_category_budget: {
    check(app, uid, a) {
      const c = categoryByName(app, uid, a.category);
      const budget = amount(a.budget, "budget");
      if (c.getString("kind") === "income" || c.getString("kind") === "transfer") throw new Error(`“${c.getString("name")}” is ${c.getString("kind")}, which doesn't take a budget.`);
      return { args: { category: c.id, name: c.getString("name"), budget }, summary: `${c.getString("name")} budget: ${money(c.getFloat("budget"))} → ${money(budget)} a month` };
    },
    apply(app, uid, a) {
      const c = app.findRecordById("categories", a.category);
      if (c.getString("user") !== uid) throw new Error("That category isn't here anymore.");
      c.set("budget", a.budget);
      app.save(c);
      return `${c.getString("name")} is now ${money(a.budget)} a month.`;
    },
  },
  recategorize_transaction: {
    check(app, uid, a) {
      let t;
      try { t = app.findRecordById("transactions", String(a.ref || "")); } catch (_) { t = null; }
      if (!t || t.getString("user") !== uid) throw new Error("No transaction with that ref. Use a ref from search_transactions.");
      if (t.getBool("split")) throw new Error("That transaction is split into parts; change it in Keel.");
      const uncategorize = String(a.category || "").toLowerCase() === "uncategorized";
      const c = uncategorize ? null : categoryByName(app, uid, a.category);
      const from = t.getString("category") ? (() => { try { return app.findRecordById("categories", t.getString("category")).getString("name"); } catch (_) { return "?"; } })() : "Uncategorized";
      const to = c ? c.getString("name") : "Uncategorized";
      if (from === to) throw new Error(`It's already in ${to}.`);
      const what = t.getString("payee") || t.getString("description");
      return { args: { ref: t.id, category: c ? c.id : "", to }, summary: `Move “${cleanText(what, 80)}” (${money(Math.abs(t.getFloat("amount")))}, ${t.getString("date").slice(0, 10)}) from ${from} to ${to}` };
    },
    apply(app, uid, a) {
      const t = app.findRecordById("transactions", a.ref);
      if (t.getString("user") !== uid) throw new Error("That transaction isn't here anymore.");
      if (a.category) { const c = app.findRecordById("categories", a.category); if (c.getString("user") !== uid) throw new Error("That category isn't here anymore."); }
      t.set("category", a.category);
      t.set("cat_manual", !!a.category);
      t.set("reviewed", true);
      app.save(t);
      // same as picking it by hand: teach Keel the merchant, and recheck paychecks for deposits
      if (a.category) { try { require(`${__hooks}/lib/rules.js`).learnFrom(app, t); } catch (_) {} }
      if (t.getFloat("amount") > 0) { try { require(`${__hooks}/lib/recurring.js`).detect(app, uid); } catch (_) {} }
      return `Moved to ${a.to}.`;
    },
  },
  set_budget_settings: {
    check(app, uid, a) {
      const owner = app.findRecordById("users", uid);
      const out = {}, parts = [];
      const show = (v, zero) => (v > 0 ? money(v) : zero);
      for (const [arg, field, label, zero] of SETTINGS) {
        if (a[arg] == null) continue;
        const v = amount(a[arg], arg);
        const was = util.round2(owner.getFloat(field));
        if (v === was) continue;
        out[field] = v;
        parts.push(`${label}: ${show(was, zero)} → ${show(v, zero)}${field === "budget_total" || field === "income_override" ? (v > 0 ? " a month" : "") : ""}`);
      }
      if (!parts.length) throw new Error("Nothing would change. Give monthly_budget, expected_income or low_balance_warning with a new value.");
      return { args: out, summary: parts.join("; ") };
    },
    apply(app, uid, a) {
      const owner = app.findRecordById("users", uid);
      for (const [, field] of SETTINGS) if (typeof a[field] === "number") owner.set(field, a[field]);
      app.save(owner);
      return "Budget settings updated.";
    },
  },
  create_bill: {
    check(app, uid, a) {
      const name = cleanText(a.name, 60);
      if (name.length < 2) throw new Error("A bill's name needs at least 2 characters.");
      const amt = positive(a.amount, "amount");
      const kind = String(a.kind || "bill").toLowerCase();
      if (BILL_KINDS.indexOf(kind) < 0) throw new Error("kind must be one of: " + BILL_KINDS.join(", "));
      const frequency = String(a.frequency || "monthly").toLowerCase();
      if (FREQUENCIES.indexOf(frequency) < 0) throw new Error("frequency must be one of: " + FREQUENCIES.join(", "));
      const next = dayArg(a.next_date, "next_date", 31, 400);
      const rec = require(`${__hooks}/lib/recurring.js`);
      const key = rec.normalizePayee(name);
      if (!key) throw new Error("Use the payee's name as it appears on transactions.");
      const dupe = app.findRecordsByFilter("recurring", "user = {:u} && status = 'active'", "", 0, 0, { u: uid })
        .find((r) => r.getString("merchant_key") === key || r.getString("name").toLowerCase() === name.toLowerCase());
      if (dupe) throw new Error(`Keel already tracks “${dupe.getString("name")}” (${money(dupe.getFloat("amount"))} ${dupe.getString("frequency")}).`);
      const c = a.category ? categoryByName(app, uid, a.category) : null;
      const what = kind === "income" ? "paycheck" : kind;
      return {
        args: { name, amount: amt, kind, frequency, next_date: next, category: c ? c.id : "", merchant_key: key },
        summary: `New ${what} “${name}”: ${money(amt)} ${frequency}, next on ${next}${c ? `, in ${c.getString("name")}` : ""}`,
      };
    },
    apply(app, uid, a) {
      if (a.category) { const c = app.findRecordById("categories", a.category); if (c.getString("user") !== uid) throw new Error("That category isn't here anymore."); }
      const r = new Record(app.findCollectionByNameOrId("recurring"));
      r.set("user", uid); r.set("name", a.name); r.set("amount", a.amount); r.set("kind", a.kind);
      r.set("frequency", a.frequency); r.set("next_date", a.next_date + " 12:00:00.000Z"); r.set("category", a.category);
      r.set("merchant_key", a.merchant_key); r.set("status", "active"); r.set("source", "manual"); r.set("edited", true);
      app.save(r);
      return `Now tracking “${a.name}”.`;
    },
  },
  create_goal: {
    check(app, uid, a) {
      const name = cleanText(a.name, 60);
      if (name.length < 2) throw new Error("A goal's name needs at least 2 characters.");
      if (app.findRecordsByFilter("goals", "user = {:u}", "", 0, 0, { u: uid }).some((g) => g.getString("name").toLowerCase() === name.toLowerCase())) throw new Error(`There's already a goal named “${name}”.`);
      const target = positive(a.target, "target");
      const td = a.target_date ? dayArg(a.target_date, "target_date", 0, 365 * 30) : "";
      let acc = null;
      if (a.account) {
        const want = String(a.account).trim().toLowerCase();
        const all = app.findRecordsByFilter("accounts", "user = {:u}", "name", 0, 0, { u: uid });
        acc = all.find((x) => x.getString("name").toLowerCase() === want) || null;
        if (!acc) throw new Error(`No account named "${a.account}". Accounts: ${all.map((x) => x.getString("name")).join(", ")}`);
      }
      return {
        args: { name, target, target_date: td, account: acc ? acc.id : "" },
        summary: `New goal “${name}”: ${money(target)}${td ? ` by ${td}` : ""}${acc ? `, tracking ${acc.getString("name")}` : ""}`,
      };
    },
    apply(app, uid, a) {
      let bal = 0;
      if (a.account) { const acc = app.findRecordById("accounts", a.account); if (acc.getString("user") !== uid) throw new Error("That account isn't here anymore."); bal = acc.getFloat("balance"); }
      const g = new Record(app.findCollectionByNameOrId("goals"));
      g.set("user", uid); g.set("name", a.name); g.set("target", a.target); g.set("account", a.account);
      g.set("target_date", a.target_date ? a.target_date + " 12:00:00.000Z" : ""); g.set("saved", 0);
      g.set("start_day", todayDay()); g.set("start_amount", util.round2(bal));
      app.save(g);
      return `Added the goal “${a.name}”.`;
    },
  },
  create_rule: {
    check(app, uid, a) {
      const R = require(`${__hooks}/lib/rules.js`);
      const pattern = cleanText(a.pattern, 120).toLowerCase();
      if (pattern && pattern.length < 3) throw new Error("A rule's text needs at least 3 characters.");
      const exact = a.amount != null ? amount(a.amount, "amount") : 0;
      const min = exact || (a.amount_min != null ? amount(a.amount_min, "amount_min") : 0);
      const max = exact || (a.amount_max != null ? amount(a.amount_max, "amount_max") : 0);
      const dir = a.direction == null || a.direction === "any" ? "" : String(a.direction).toLowerCase();
      if (["", "in", "out"].indexOf(dir) < 0) throw new Error("direction must be in, out or any.");
      const rule = { pattern, min, max, dir };
      if (!R.hasCondition(rule)) throw new Error("Give pattern, an amount (amount, amount_min or amount_max), or both.");
      if (min > 0 && max > 0 && min > max) throw new Error("amount_min is more than amount_max.");
      // an amount-only rule catches everything at that amount, so keep it narrow
      if (!pattern && !(min > 0 && max > 0 && max - min <= Math.max(1, max * 0.05))) throw new Error("A rule without text needs a narrow amount: an exact amount, or a range within 5%.");
      const c = categoryByName(app, uid, a.category);
      const same = (r) => r.pattern === pattern && r.min === min && r.max === max && r.dir === dir;
      if (app.findRecordsByFilter("rules", "user = {:u}", "", 0, 0, { u: uid }).map(R.ruleOf).some(same)) throw new Error(`There's already that rule (${R.describeRule(rule)}).`);
      return { args: { pattern, min, max, dir, category: c.id, name: c.getString("name") }, summary: `Rule: ${R.describeRule(rule)} → ${c.getString("name")}` };
    },
    apply(app, uid, a) {
      const c = app.findRecordById("categories", a.category);
      if (c.getString("user") !== uid) throw new Error("That category isn't here anymore.");
      const r = new Record(app.findCollectionByNameOrId("rules"));
      r.set("user", uid); r.set("pattern", a.pattern); r.set("category", a.category);
      r.set("amount_min", a.min || 0); r.set("amount_max", a.max || 0); r.set("direction", a.dir || "");
      require(`${__hooks}/lib/rules.js`).tidyRuleRecord(r);
      app.save(r);
      let n = 0;
      try { n = require(`${__hooks}/lib/rules.js`).applyToUncategorized(app, uid) || 0; } catch (_) {}
      return `Rule added${typeof n === "number" && n ? `; filed ${n} uncategorized transaction${n === 1 ? "" : "s"}` : ""}.`;
    },
  },
};

function expireOld(app, uid) {
  app.db().newQuery("UPDATE agent_changes SET status = 'expired' WHERE user = {:u} AND status = 'pending' AND created < {:c}")
    .bind({ u: uid, c: stamp(Date.now() - EXPIRE_DAYS * 86400000) }).execute();
}

function propose(app, uid, auth, action, args, perms) {
  const def = ACTIONS[action];
  if (!def) throw new Error("Unknown change.");
  expireOld(app, uid);
  if (app.countRecords("agent_changes", $dbx.hashExp({ user: uid, status: "pending" })) >= MAX_PENDING) throw new Error(`There are already ${MAX_PENDING} suggestions waiting. Ask the person to review them in Keel first.`);
  const out = def.check(app, uid, args || {});
  const auto = !!(perms && perms[AUTO_KEY[action]]);
  // auto-approved, but the person wants the agent to check with them in the chat first
  if (auto && perms[CONFIRM_KEY[action]] && !(args && args.confirmed === true)) {
    return {
      status: "needs_confirmation", summary: out.summary,
      ask: `Before I do this, can you confirm: ${out.summary}?`,
      note: "Nothing has changed. Ask the person this in the conversation. If they say yes, call this tool again with the same arguments plus confirmed: true and it will be applied right away. If they say no, don't.",
    };
  }
  const rec = new Record(app.findCollectionByNameOrId("agent_changes"));
  rec.set("user", uid);
  rec.set("key_id", auth.key.id);
  rec.set("label", auth.key.getString("label"));
  rec.set("action", action);
  rec.set("args", out.args);
  rec.set("summary", out.summary.slice(0, 400));
  rec.set("reason", cleanText(args && args.reason, 500));
  rec.set("status", "pending");
  app.save(rec);

  // the person chose to approve this kind automatically for this agent
  let capped = false;
  if (auto) {
    const since = stamp(Date.now() - 86400000);
    const today = app.findRecordsByFilter("agent_changes", "key_id = {:k} && decided_by = 'auto' && created > {:s}", "", 0, 0, { k: auth.key.id, s: since }).length;
    if (today < AUTO_PER_DAY) {
      const done = decide(app, uid, "auto", rec.id, true);
      return done.status === "approved"
        ? { change: rec.id, status: "approved", summary: out.summary, result: done.result, note: "Applied: the person set this kind of change to be approved automatically. Tell them it's done." }
        : { change: rec.id, status: done.status, summary: out.summary, result: done.result };
    }
    capped = true;
  }
  nudge(app, auth);
  return { change: rec.id, status: "pending", summary: out.summary, note: (capped ? `This agent reached its ${AUTO_PER_DAY} automatic approvals for the day, so this one waits. ` : "") + "Nothing has changed yet. The person approves or declines this in Keel (Settings > AI agents). Check later with get_pending_changes." };
}

// a phone notification, at most every 10 minutes per person
function nudge(app, auth) {
  try {
    const push = require(`${__hooks}/lib/push.js`);
    if (!push.available()) return;
    const slot = "agent_nudge:" + auth.user.id;
    const last = app.store().get(slot) || 0;
    if (Date.now() - last < 600000) return;
    app.store().set(slot, Date.now());
    push.sendTo(app, [auth.user.id], { title: `${auth.key.getString("label")} suggested a change`, body: "Open Keel to approve or decline it.", url: "/#/settings?ai", tag: "agent-change" });
  } catch (_) {}
}

const plain = (r) => ({
  id: r.id, label: r.getString("label"), action: r.getString("action"), summary: r.getString("summary"), reason: r.getString("reason"),
  status: r.getString("status"), result: r.getString("result"), auto: r.getString("decided_by") === "auto", created: r.getString("created"), decided_at: r.getString("decided_at") || null,
});

function list(app, uid, opts) {
  expireOld(app, uid);
  const o = opts || {};
  const filter = o.pending ? "user = {:u} && status = 'pending'" : "user = {:u}";
  return app.findRecordsByFilter("agent_changes", filter, o.pending ? "created" : "-created", o.limit || 50, 0, { u: uid }).map(plain);
}

function decide(app, uid, deciderId, id, approve) {
  let rec;
  try { rec = app.findRecordById("agent_changes", id); } catch (_) { throw new Error("That suggestion isn't here anymore."); }
  if (rec.getString("user") !== uid) throw new Error("That suggestion isn't here anymore.");
  if (rec.getString("status") !== "pending") throw new Error("That suggestion was already handled.");
  rec.set("decided_by", deciderId);
  rec.set("decided_at", stamp(Date.now()));
  if (!approve) {
    rec.set("status", "declined");
    app.save(rec);
    return plain(rec);
  }
  const def = ACTIONS[rec.getString("action")];
  let args = {};
  try { args = JSON.parse(rec.getString("args") || "{}"); } catch (_) {}
  try {
    let result = "";
    app.runInTransaction((tx) => { result = def.apply(tx, uid, args); });
    rec.set("status", "approved");
    rec.set("result", String(result).slice(0, 500));
  } catch (err) {
    rec.set("status", "failed");
    rec.set("result", util.errMsg(err).slice(0, 500));
  }
  app.save(rec);
  return plain(rec);
}

module.exports = { AUTO_PER_DAY, ACTIONS, propose, list, decide, KINDS };
