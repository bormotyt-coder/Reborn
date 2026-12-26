// ═══════════════════════════════════════════════════════════════
// Pay periods and the daily safe-to-spend. Pure functions, no DOM.
// Dates are 'YYYY-MM-DD' strings. Payday is 1–28.
//
// pot   = salary − savings − money set aside for fixed bills
// daily = (pot − spent before today) ÷ days left, today included,
//         so anything unspent spreads over the rest of the period.
// ═══════════════════════════════════════════════════════════════
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpendPlan = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // [category id, label]. Charges up to the amount set aside don't touch the daily number.
  const FIXED = [
    ['loans', 'Loans'],
    ['bills', 'Utilities & phone'],
    ['subs', 'Subscriptions & gym'],
    ['family', 'Money home'],
  ];

  const DAY = 864e5;
  const parts = (s) => s.split('-').map(Number);
  const dayNumber = (s) => { const [y, m, d] = parts(s); return Date.UTC(y, m - 1, d) / DAY; };
  const iso = (y, monthIndex, d) => new Date(Date.UTC(y, monthIndex, d)).toISOString().slice(0, 10);

  function periodStart(date, payday) {
    const [y, m, d] = parts(date);
    return iso(y, d >= payday ? m - 1 : m - 2, payday);
  }
  function shiftPeriod(start, n) {
    const [y, m, d] = parts(start);
    return iso(y, m - 1 + n, d);
  }

  function pot(settings) {
    if (!settings.salary) return null;
    const fixed = settings.fixed || {};
    return settings.salary - (settings.savings || 0)
      - FIXED.reduce((a, [id]) => a + (fixed[id] || 0), 0);
  }

  // items: [{ kind: 'expense'|'refund'|…, value, category }] in the home currency.
  // Returns what counts against the pot, and where a fixed bill overran.
  function charge(items, settings) {
    const fixed = settings.fixed || {};
    const byFixed = {};
    let total = 0;
    for (const t of items) {
      const sign = t.kind === 'expense' ? 1 : t.kind === 'refund' ? -1 : 0;
      if (!sign || t.value === null) continue;
      if (fixed[t.category] > 0 && FIXED.some(([id]) => id === t.category)) {
        byFixed[t.category] = (byFixed[t.category] || 0) + sign * t.value;
      } else {
        total += sign * t.value;
      }
    }
    const overruns = [];
    for (const [id, label] of FIXED) {
      const over = (byFixed[id] || 0) - fixed[id];
      if (over > 0.005) { total += over; overruns.push({ id, label, amount: over }); }
    }
    return { total, overruns };
  }

  // The state of the period that contains `today`. Items must all be from it.
  function today(items, settings, date) {
    const money = pot(settings);
    if (money === null) return null;
    const start = periodStart(date, settings.payday);
    const daysLeft = dayNumber(shiftPeriod(start, 1)) - dayNumber(date);
    const all = charge(items, settings);
    const before = charge(items.filter(t => t.date !== date), settings).total;
    const spentToday = all.total - before;
    const daily = (money - before) / daysLeft;
    return {
      pot: money,
      daysLeft,
      daily,
      spentToday,
      leftToday: daily - spentToday,
      leftInPeriod: money - all.total,
      tomorrow: daysLeft > 1 ? (money - all.total) / (daysLeft - 1) : null,
      charged: all.total,
      overruns: all.overruns,
    };
  }

  return { FIXED, periodStart, shiftPeriod, pot, charge, today };
});
