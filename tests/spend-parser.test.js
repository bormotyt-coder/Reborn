// Run with:  node tests/spend-parser.test.js
// All messages here are invented. This repo is public: never add a real bank text.
'use strict';
const assert = require('assert');
const P = require('../spend/parser.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e.stack || e).split('\n').slice(0, 4).join('\n    ')); process.exitCode = 1; }
}

function is(text, expected) {
  const got = P.parse(text);
  for (const k of Object.keys(expected)) {
    assert.strictEqual(got[k], expected[k], `${k}: ${JSON.stringify(got[k])} != ${JSON.stringify(expected[k])} for "${text}"`);
  }
}

test('card purchase, ignores the balance', () => {
  is('Purchase of AED 45.50 with Debit Card ending 1234 at CARREFOUR MALL, DUBAI. Avl Balance is AED 1,200.00',
    { kind: 'expense', amount: 45.5, currency: 'AED', merchant: 'CARREFOUR MALL' });
});

test('balance listed first is still skipped', () => {
  is('Available balance: $900.00. You spent $12.99 at Netflix.',
    { kind: 'expense', amount: 12.99, currency: 'USD', merchant: 'Netflix' });
});

test('amount before the currency, merchant after time', () => {
  is('Your card was charged 1,234.00 SAR at 14:32 at Jarir Bookstore on 12/12/2026',
    { kind: 'expense', amount: 1234, currency: 'SAR', merchant: 'Jarir Bookstore' });
});

test('debited to account then merchant', () => {
  is('INR 2,499 debited from a/c XX8890 to Amazon Pay on 01-12-26. Bal INR 10,000',
    { kind: 'expense', amount: 2499, currency: 'INR', merchant: 'Amazon Pay' });
});

test('european decimals and symbols', () => {
  is('Payment of €1.234,56 to Booking.com was made with your card',
    { kind: 'expense', amount: 1234.56, currency: 'EUR', merchant: 'Booking.com' });
});

test('russian purchase', () => {
  is('Покупка 1 250,50 ₽ Пятерочка. Остаток 10 000 ₽',
    { kind: 'expense', amount: 1250.5, currency: 'RUB' });
});

test('three-decimal currencies', () => {
  is('Purchase of KWD 12.500 at Sultan Center', { amount: 12.5, currency: 'KWD' });
  is('Purchase of AED 12,500 at Gold Souk', { amount: 12500 });
});

test('cash withdrawal', () => {
  is('AED 500.00 withdrawn from ATM using card ending 1111', { kind: 'expense', amount: 500 });
  assert.strictEqual(P.categorize('', {}, 'AED 500.00 withdrawn from ATM'), 'cash');
});

test('salary is money in, refunds are their own kind', () => {
  is('Salary of AED 10,000.00 has been credited to your account', { kind: 'income', amount: 10000 });
  is('Refund of AED 30.00 for your purchase at Noon.com', { kind: 'refund', amount: 30 });
  is('Refund of AED 30.00 credited to your Credit Card', { kind: 'refund' });
});

test('credit card bill payments are not spending', () => {
  for (const t of [
    'Credit card payment of AED 3,200.50 was successful',
    'AED 3,200.50 has been debited from your account towards your Credit Card ending 1111',
    'Your payment of AED 3,200.50 has been received on your Credit Card',
    'We have received your payment of AED 3,200.50 for Credit Card ending 1111',
  ]) is(t, { kind: 'ignored', reason: 'Card bill payment', amount: 3200.5 });
});

test('purchases made with a credit card still count', () => {
  is('Payment of AED 45.00 to Talabat using your Credit Card', { kind: 'expense', amount: 45 });
  is('AED 45.00 debited for Credit Card purchase at Zara', { kind: 'expense' });
  is('Purchase of AED 45.00 with Credit Card ending 1111 at Zara. Available limit AED 9,000', { kind: 'expense' });
});

test('"credit card" is not money in', () => {
  is('AED 80.00 spent on your Credit Card at Shell', { kind: 'expense', merchant: 'Shell' });
});

test('one-time codes are ignored', () => {
  is('123456 is your OTP for a purchase of AED 50.00 at Shop', { kind: 'ignored', amount: null });
  is('Your verification code is 9921. Do not share it.', { kind: 'ignored' });
  is('Use 445566 as your OTP to pay AED 10', { kind: 'ignored' });
});

test('a "never share your OTP" footer does not hide a purchase', () => {
  is('AED 20.00 spent at Costa Coffee. Never share your OTP or password.',
    { kind: 'expense', amount: 20, merchant: 'Costa Coffee' });
});

test('declined payments are ignored', () => {
  is('Your transaction of AED 90.00 at Zara was declined due to insufficient funds', { kind: 'ignored' });
});

test('marketing is ignored, unclear messages go to review', () => {
  is('Enjoy our new app today!', { kind: 'ignored' });
  is('AED 75.00 - Ref 99812', { kind: 'review', amount: 75 });
  is('A purchase was made on your card', { kind: 'review', amount: null });
});

test('delivery, nights out and fixed bills get their own categories', () => {
  const is = (m, c) => assert.strictEqual(P.categorize(m, {}), c, m);
  is('TALABAT', 'delivery'); is('Careem Food', 'delivery'); is('Noon Food', 'delivery');
  is('Careem', 'transport'); is('Noon.com', 'shopping');
  is('Sky Lounge', 'fun'); is('VOX Cinemas', 'fun');
  is('Netflix', 'subs'); is('Gym Nation Fitness', 'subs');
  is('DEWA', 'bills'); is('Lulu Exchange', 'family'); is('Lulu Hypermarket', 'groceries');
});

test('a utility named without "at" or "to" is still a bill', () => {
  const text = 'AED 500 debited for DEWA';
  assert.strictEqual(P.categorize(P.parse(text).merchant, {}, text), 'bills');
});

test('categories: keywords, then learned rules win', () => {
  assert.strictEqual(P.categorize('CARREFOUR MALL', {}), 'groceries');
  assert.strictEqual(P.categorize('Uber Eats', {}), 'delivery');
  assert.strictEqual(P.categorize('UBER *TRIP', {}), 'transport');
  assert.strictEqual(P.categorize('Corner Place', {}), 'other');
  assert.strictEqual(P.categorize('CORNER PLACE 0042', { 'corner place': 'dining' }), 'dining');
  assert.strictEqual(P.categorize('constructor', {}), 'other');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
