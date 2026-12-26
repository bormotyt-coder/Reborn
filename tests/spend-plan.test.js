// Run with:  node tests/spend-plan.test.js
// All figures are invented.
'use strict';
const assert = require('assert');
const L = require('../spend/plan.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e.stack || e).split('\n').slice(0, 4).join('\n    ')); process.exitCode = 1; }
}

const plan = { payday: 20, salary: 10000, savings: 2000, fixed: { loans: 1500, bills: 500, subs: 200, family: 0 } };
const spend = (date, value, category = 'other', kind = 'expense') => ({ date, value, category, kind });

test('periods run payday to payday, across years', () => {
  assert.strictEqual(L.periodStart('2026-12-20', 20), '2026-12-20');
  assert.strictEqual(L.periodStart('2026-12-19', 20), '2026-11-20');
  assert.strictEqual(L.periodStart('2027-01-05', 20), '2026-12-20');
  assert.strictEqual(L.shiftPeriod('2026-12-20', 1), '2027-01-20');
  assert.strictEqual(L.shiftPeriod('2027-01-20', -1), '2026-12-20');
});

test('pot is salary less savings and fixed bills', () => {
  assert.strictEqual(L.pot(plan), 5800);
  assert.strictEqual(L.pot({ payday: 20 }), null);
});

test('daily amount covers today through the day before payday', () => {
  const s = L.today([], plan, '2027-01-10');
  assert.strictEqual(s.daysLeft, 10);
  assert.strictEqual(s.daily, 580);
  assert.strictEqual(L.today([], plan, '2027-01-19').daysLeft, 1);
  assert.strictEqual(L.today([], plan, '2027-01-19').tomorrow, null);
});

test('today’s spending comes off today; earlier spending spreads', () => {
  const s = L.today([spend('2027-01-02', 800), spend('2027-01-10', 100)], plan, '2027-01-10');
  assert.strictEqual(s.daily, 500);
  assert.strictEqual(s.spentToday, 100);
  assert.strictEqual(s.leftToday, 400);
  assert.strictEqual(Math.round(s.tomorrow), 544);
});

test('set-aside bills leave the daily number alone, overruns do not', () => {
  const ok = L.today([spend('2027-01-10', 450, 'bills')], plan, '2027-01-10');
  assert.strictEqual(ok.spentToday, 0);
  assert.strictEqual(ok.overruns.length, 0);
  const over = L.today([spend('2027-01-05', 450, 'bills'), spend('2027-01-10', 150, 'bills')], plan, '2027-01-10');
  assert.strictEqual(over.spentToday, 100);
  assert.deepStrictEqual(over.overruns, [{ id: 'bills', label: 'Utilities & phone', amount: 100 }]);
});

test('a fixed category with nothing set aside counts as spending', () => {
  assert.strictEqual(L.today([spend('2027-01-10', 300, 'family')], plan, '2027-01-10').spentToday, 300);
});

test('refunds give money back; salary and ignored entries do not', () => {
  const s = L.today([
    spend('2027-01-10', 200), spend('2027-01-10', 50, 'other', 'refund'),
    spend('2027-01-10', 9000, 'other', 'income'), spend('2027-01-10', 900, 'other', 'ignored'),
  ], plan, '2027-01-10');
  assert.strictEqual(s.spentToday, 150);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
