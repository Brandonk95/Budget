// Budget analysis: spending vs budget, pace projection, history-based suggestions,
// recurring bills (from recurring.js), a daily spend curve and plain-language tips.

const util = require(`${__hooks}/lib/util.js`);

const HISTORY_MONTHS = 6;

function compute(app, userId, monthKey) {
  const r = util.monthRange(monthKey);
  const histStart = util.monthRange(util.shiftMonth(r.key, -HISTORY_MONTHS)).start;
  const now = new Date();
  const isCurrent = r.key === util.currentMonth();
  const isFuture = r.start > util.today();
  const elapsed = isCurrent ? now.getDate() : (isFuture ? 0 : r.days);
  const remainingDays = isCurrent ? r.days - now.getDate() + 1 : 0;

  const cats = app.findRecordsByFilter("categories", "user = {:u}", "name", 0, 0, { u: userId }).map((c) => ({
    id: c.id, name: c.getString("name"), kind: c.getString("kind"), budget: c.getFloat("budget"),
    icon: c.getString("icon"), archived: c.getBool("archived"), rollover: c.getBool("rollover"),
  }));
  const catById = {};
  for (const c of cats) catById[c.id] = c;

  // split transactions count as their parts
  const txs = require(`${__hooks}/lib/splits.js`).expand(app, userId, app.findRecordsByFilter(
    "transactions",
    "user = {:u} && account.on_budget = true && exclude = false && date >= {:s} && date < {:e}",
    "date", 0, 0, { u: userId, s: histStart, e: r.end },
  ).map((t) => ({
    id: t.id, date: t.getString("date"), amount: t.getFloat("amount"), category: t.getString("category"),
    description: t.getString("description"), payee: t.getString("payee"), split: t.getBool("split"), estimated: t.getBool("estimated"),
  })), histStart, r.end);

  // per month, per category net amounts
  const byMonth = {}; // month -> { income, spend, cat: {id: net}, uncat }
  const blank = () => ({ income: 0, spend: 0, needs: 0, wants: 0, savings: 0, cat: {}, uncatSpend: 0, uncatCount: 0 });
  // daily spend for this month and last month (cumulative "spent so far" chart)
  const prevKey = util.shiftMonth(r.key, -1);
  const dayCur = {}, dayPrev = {};
  // per day, per category, so a refund (or a deposit filed under a spending category) can bring
  // its category down to $0 but never below, the same way the month's totals count it
  const addDay = (t, v, key) => {
    const m = t.date.slice(0, 7);
    const box = m === r.key ? dayCur : m === prevKey ? dayPrev : null;
    if (!box) return;
    const d = parseInt(t.date.slice(8, 10), 10);
    const day = (box[d] = box[d] || {});
    day[key] = (day[key] || 0) + v;
  };
  for (const t of txs) {
    const m = t.date.slice(0, 7);
    const b = (byMonth[m] = byMonth[m] || blank());
    const c = catById[t.category];
    if (c && c.kind === "transfer") continue;
    if (c && c.kind === "income") { b.income += t.amount; continue; }
    if (!c) {
      if (t.amount > 0) b.income += t.amount;
      else { b.uncatSpend += -t.amount; b.spend += -t.amount; addDay(t, -t.amount, ""); }
      if (!t.estimated) b.uncatCount++; // an estimated pending charge isn't something to categorize
      continue;
    }
    b.cat[c.id] = (b.cat[c.id] || 0) + t.amount;
    addDay(t, -t.amount, c.id);
  }
  const cumulative = (box, n) => {
    const out = [];
    const run = {};
    for (let d = 1; d <= n; d++) {
      for (const k in box[d] || {}) run[k] = (run[k] || 0) + box[d][k];
      let total = 0;
      for (const k in run) total += Math.max(0, run[k]);
      out.push(util.round2(total));
    }
    return out;
  };
  for (const m in byMonth) {
    const b = byMonth[m];
    for (const id in b.cat) {
      const spent = Math.max(0, -b.cat[id]);
      b.spend += spent;
      b[catById[id].kind] += spent;
    }
  }

  const cur = byMonth[r.key] || blank();
  const pastKeys = [];
  for (let i = 1; i <= 3; i++) pastKeys.push(util.shiftMonth(r.key, -i));
  const pastWithData = pastKeys.filter((k) => byMonth[k]);
  const avg = (fn) => (pastWithData.length ? pastWithData.reduce((s, k) => s + fn(byMonth[k]), 0) / pastWithData.length : 0);

  const w = r.days ? elapsed / r.days : 1;
  const prevMonth = byMonth[prevKey] || blank();
  const categories = cats.filter((c) => c.kind !== "transfer" && !c.archived).map((c) => {
    const spent = c.kind === "income" ? 0 : Math.max(0, -(cur.cat[c.id] || 0));
    // rollover: last month's leftover (or overspend) carries into this month
    const carry = c.rollover && c.budget > 0 && c.kind !== "income"
      ? util.round2(c.budget - Math.max(0, -(prevMonth.cat[c.id] || 0))) : 0;
    const available = Math.max(0, c.budget + carry);
    const avg3 = avg((b) => Math.max(0, -(b.cat[c.id] || 0)));
    let projected = spent;
    if (isCurrent && c.kind !== "income") {
      if (c.kind === "wants") {
        const pace = elapsed ? (spent / elapsed) * r.days : 0;
        projected = Math.max(spent, pace * w + avg3 * (1 - w));
      } else {
        projected = Math.max(spent, avg3);
      }
    }
    const suggested = avg3 > 0 ? Math.ceil(avg3 / 5) * 5 : 0;
    return {
      id: c.id, name: c.name, kind: c.kind, icon: c.icon, budget: c.budget, rollover: c.rollover,
      carry, available: util.round2(available),
      spent: util.round2(spent), remaining: util.round2(available - spent),
      pct: c.budget > 0 ? Math.round((spent / Math.max(available, 0.01)) * 100) : null,
      projected: util.round2(projected), avg3: util.round2(avg3), suggested,
    };
  });

  const spendCats = categories.filter((c) => c.kind !== "income");
  // Rocket Money-style: one overall budget; category budgets carve out pieces and
  // "Everything else" covers spending in categories without their own budget.
  const catBudget = spendCats.filter((c) => c.budget > 0).reduce((s, c) => s + c.available, 0);
  let incomeOverride = 0, budgetSetting = 0;
  try {
    const u = app.findRecordById("users", userId);
    incomeOverride = u.getFloat("income_override");
    budgetSetting = u.getFloat("budget_total");
  } catch (_) {}
  // "Everything else" is the total minus the category budgets as set (not counting rollover), so
  // money a category carries over adds to the month instead of being taken from Everything else.
  const catBase = spendCats.filter((c) => c.budget > 0).reduce((s, c) => s + c.budget, 0);
  const elseBudget = Math.max(0, budgetSetting - catBase);
  const totalBudget = catBudget + elseBudget;
  const elseSpent = spendCats.filter((c) => !(c.budget > 0)).reduce((s, c) => s + c.spent, 0) + cur.uncatSpend;
  const everythingElse = {
    budget: util.round2(elseBudget), spent: util.round2(elseSpent), remaining: util.round2(elseBudget - elseSpent),
    pct: elseBudget > 0 ? Math.round((elseSpent / elseBudget) * 100) : null,
    avg3: util.round2(avg((b) => spendCats.filter((c) => !(c.budget > 0)).reduce((s, c) => s + Math.max(0, -(b.cat[c.id] || 0)), 0) + b.uncatSpend)),
  };
  const avgSpend = avg((b) => b.spend);
  const income = cur.income;
  const avgIncome = avg((b) => b.income);
  const expectedIncome = incomeOverride > 0 ? incomeOverride : Math.max(income, avgIncome);
  const spent = cur.spend;
  // projectedSpend is set once bills are known (below): one projection for the whole app
  const budgetLeft = totalBudget - spent;
  const safePerDay = remainingDays > 0 ? Math.max(0, budgetLeft) / remainingDays : 0;

  // 50/30/20 split on this month's (or typical) income
  const base = expectedIncome || 1;
  const split = {
    needs: util.round2(cur.needs), wants: util.round2(cur.wants), savings: util.round2(cur.savings),
    needs_pct: Math.round((cur.needs / base) * 100),
    wants_pct: Math.round((cur.wants / base) * 100),
    savings_pct: Math.round(((expectedIncome - cur.needs - cur.wants) / base) * 100),
  };

  let bills = { expenses: 0, subscriptions: 0, bills: 0, income: 0, due_this_month: 0, paid_this_month: 0, remaining_this_month: 0 };
  let recurringCount = 0;
  let billList = [], recCal = [];
  try {
    const rec = require(`${__hooks}/lib/recurring.js`).list(app, userId, r.key);
    bills = rec.totals;
    recurringCount = rec.items.filter((x) => x.status === "active" && x.kind !== "income").length;
    billList = rec.calendar.filter((c) => c.kind !== "income");
    recCal = rec.calendar;
  } catch (err) { app.logger().error("recurring list", "error", util.errMsg(err)); }
  const recurringTotal = bills.expenses;

  // The month's projected spending, used everywhere (Overview, tips, agents): what's spent, plus
  // bills still due, plus day-to-day spending so far carried through the rest of the month. Bills
  // are lumpy (rent on the 1st), so only everyday spending is extrapolated. In the first week this
  // month's everyday rate is blended with a usual month's, so one early purchase doesn't swing it.
  let projectedSpend = spent;
  if (isCurrent) {
    const billsPaid = bills.paid_this_month || 0, billsDue = bills.remaining_this_month || 0;
    const everyday = Math.max(0, spent - billsPaid);
    const rateNow = elapsed > 0 ? everyday / elapsed : 0;
    const usualRate = Math.max(0, avgSpend - recurringTotal) / r.days;
    const w = avgSpend > 0 ? Math.min(1, elapsed / 7) : 1;
    projectedSpend = spent + billsDue + (rateNow * w + usualRate * (1 - w)) * Math.max(0, remainingDays - 1);
  }

  // Income the tip measures against: paychecks Keel expects this month (what landed, or the usual
  // amount if still to come) plus other income that's already in. Falls back to expected income
  // when Keel doesn't know any paychecks.
  let paycheckIncome = 0, paychecksKnown = false, paychecksIn = 0;
  for (const c of recCal) {
    if (c.kind !== "income" || c.lapsed) continue;
    paychecksKnown = true;
    paycheckIncome += c.paid ? c.paid_amount : c.amount;
    if (c.paid) paychecksIn += c.paid_amount;
  }
  const otherIncome = Math.max(0, income - paychecksIn);
  const tipIncome = paychecksKnown ? paycheckIncome + otherIncome : expectedIncome;

  const trend = [];
  for (let i = 5; i >= 0; i--) {
    const k = util.shiftMonth(r.key, -i);
    const b = byMonth[k] || blank();
    trend.push({ month: k, income: util.round2(b.income), spend: util.round2(b.spend) });
  }

  // ---- tips ----
  const tips = [];
  const money = util.money;
  for (const c of spendCats) {
    if (c.budget > 0 && c.spent > c.available) {
      tips.push({ level: "bad", text: `You've passed your ${c.name} budget by ${money(c.spent - c.available)}. Moving money from another category keeps the month balanced.` });
    } else if (isCurrent && c.budget > 0 && c.projected > c.available * 1.05) {
      tips.push({ level: "warn", text: `${c.name} is heading toward ${money(c.projected)} of ${money(c.available)}. Keeping it to ${money(Math.max(0, c.available - c.spent) / Math.max(1, remainingDays))}/day keeps you on course.` });
    }
    if (c.budget === 0 && c.spent > 0 && totalBudget === 0) {
      tips.push({ level: "info", text: `${c.name}: ${money(c.spent)} spent with no budget yet. ${money(c.suggested || Math.ceil(c.spent / 5) * 5)} would be a good starting point.` });
    }
  }
  if (everythingElse.budget > 0 && everythingElse.spent > everythingElse.budget) {
    tips.push({ level: "bad", text: `You've passed your “Everything else” budget by ${money(everythingElse.spent - everythingElse.budget)}. Giving the biggest categories their own budget shows where it's going.` });
  }
  if (totalBudget === 0 && avgSpend > 0) {
    tips.push({ level: "info", text: `You usually spend about ${money(avgSpend)} a month. Set a budget on the Budget page to see what's left as you go.` });
  }
  if (cur.uncatCount > 0) {
    tips.push({ level: "info", text: `${cur.uncatCount} transaction${cur.uncatCount === 1 ? "" : "s"} this month ${cur.uncatCount === 1 ? "needs" : "need"} a category. Sorting them (and saving a rule) keeps your budget accurate.` });
  }
  if (expectedIncome > 0) {
    const unassigned = expectedIncome - totalBudget;
    if (unassigned > 50) {
      tips.push({ level: "good", text: `${money(unassigned)} of your typical income isn't planned yet. Consider putting it toward a goal or savings.` });
    } else if (unassigned < -50) {
      tips.push({ level: "bad", text: `Your budget is ${money(-unassigned)} more than your typical income (${money(expectedIncome)}). Trimming a category or two brings it back in line.` });
    }
    // Uses the same projection as everywhere else. Wait a week so it's this month's pace, and say
    // the numbers (and where the income comes from) so the tip can be checked.
    if (isCurrent && elapsed >= 7 && tipIncome > 0) {
      const paceSpend = projectedSpend;
      const savingsRate = (tipIncome - paceSpend + cur.savings) / tipIncome;
      const incWhat = paychecksKnown
        ? `${money(tipIncome)} income (${money(paycheckIncome)} in paychecks${otherIncome >= 1 ? ` plus ${money(otherIncome)} other income` : ""})`
        : `${money(tipIncome)} income`;
      if (savingsRate < 0.1) {
        tips.push({
          level: "warn",
          text: paceSpend > tipIncome
            ? `At this month's pace you'll spend about ${money(paceSpend)}, ${money(paceSpend - tipIncome)} more than your ${incWhat}.`
            : `At this month's pace you'll spend about ${money(paceSpend)} of your ${incWhat}, saving ${Math.round(savingsRate * 100)}%. Many people aim for 10–20%.`,
        });
      }
    }
    if (split.wants_pct > 30) {
      tips.push({ level: "info", text: `Wants are ${split.wants_pct}% of income. The 50/30/20 guideline suggests about 30%.` });
    }
  }
  if (recurringTotal > 0) {
    tips.push({ level: "info", text: `About ${money(recurringTotal)} a month goes to bills and subscriptions across ${recurringCount} merchant${recurringCount === 1 ? "" : "s"}. The Recurring page is a good place to spot anything you no longer use.` });
  }
  if (txs.length && totalBudget > 0 && isCurrent && !tips.some((t) => t.level === "bad" || t.level === "warn")) {
    tips.unshift({ level: "good", text: "You're on track this month." });
  }
  if (!txs.length) {
    tips.push({ level: "info", text: "No transactions yet. Connect a bank on the Accounts page or import a CSV to get started." });
  }

  return {
    month: r.key, days: r.days, elapsed, remaining_days: remainingDays, is_current: isCurrent,
    income: util.round2(income), expected_income: util.round2(expectedIncome),
    spent: util.round2(spent), budgeted: util.round2(totalBudget),
    budget_left: util.round2(budgetLeft), projected_spend: util.round2(projectedSpend),
    month_income: { paychecks: util.round2(paycheckIncome), other: util.round2(otherIncome), total: util.round2(tipIncome), from_paychecks: paychecksKnown },
    safe_per_day: util.round2(safePerDay), uncategorized: { count: cur.uncatCount, amount: util.round2(cur.uncatSpend) },
    split, categories, bills, recurring_total: util.round2(recurringTotal), trend, tips,
    income_override: util.round2(incomeOverride),
    budget_setting: util.round2(budgetSetting), category_budgeted: util.round2(catBudget), category_base: util.round2(catBase),
    everything_else: everythingElse, avg_spend: util.round2(avgSpend), bill_list: billList,
    goals_monthly: util.round2(goalsMonthly(app, userId)),
    daily: {
      current: cumulative(dayCur, r.days),
      previous: cumulative(dayPrev, util.monthRange(prevKey).days),
      today: elapsed,
    },
  };
}

// What to set aside each month to hit every dated goal on time (linked goals use the account balance).
function goalsMonthly(app, userId) {
  try { return require(`${__hooks}/lib/goals.js`).monthlyNeed(app, userId); } catch (_) { return 0; }
}

module.exports = { compute };
