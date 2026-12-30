import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/domain.js';

test('monthly schedule: 12 equal installments summing to annual rent', () => {
  const s = D.leaseSchedule('2026-01-15', 2400000, 'monthly');
  assert.equal(s.length, 12);
  assert.equal(s.reduce((a, i) => a + i.amountMinor, 0), 2400000);
  assert.equal(s[0].dueDate, '2026-01-15'); assert.equal(s[11].dueDate, '2026-12-15');
});
test('quarterly cheques: 4 installments 3 months apart', () => {
  const s = D.leaseSchedule('2026-01-01', 3600000, 'quarterly');
  assert.deepEqual(s.map((i) => i.dueDate), ['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01']);
  assert.ok(s.every((i) => i.amountMinor === 900000));
});
test('semiannual and annual frequencies', () => {
  assert.equal(D.leaseSchedule('2026-03-01', 100000, 'semiannual').length, 2);
  const a = D.leaseSchedule('2026-03-01', 100000, 'annual');
  assert.equal(a.length, 1); assert.equal(a[0].amountMinor, 100000);
});
test('custom cheque count spreads across the year (3 cheques)', () => {
  const s = D.leaseSchedule('2026-01-01', 300000, 'quarterly', 3);
  assert.deepEqual(s.map((i) => i.dueDate), ['2026-01-01', '2026-05-01', '2026-09-01']);
});
test('month-end clamping: Jan 31 -> Feb 28 -> Mar 31', () => {
  assert.equal(D.addMonthsClamp('2026-01-31', 1), '2026-02-28');
  assert.equal(D.addMonthsClamp('2026-01-31', 2), '2026-03-31');
  assert.equal(D.addMonthsClamp('2028-01-31', 1), '2028-02-29');
});
test('splitAmount distributes remainder minor units first', () => {
  assert.deepEqual(D.splitAmount(100001, 3), [33334, 33334, 33333]);
  assert.throws(() => D.splitAmount(-1, 3));
  assert.throws(() => D.splitAmount(100, 0));
});
test('lease end date is day before anniversary', () => {
  assert.equal(D.leaseEndDate('2026-01-01'), '2026-12-31');
  assert.equal(D.leaseEndDate('2026-06-15'), '2027-06-14');
});
test('prorateMonthly for mid-month move-in', () => {
  const r = D.prorateMonthly(310000, '2026-01-16', '2026-01-31');
  assert.equal(r.days, 16); assert.equal(r.daysInMonth, 31); assert.equal(r.amountMinor, 160000);
});
test('prorateAnnual uses actual/365', () => {
  assert.equal(D.prorateAnnual(3650000, '2026-01-01', '2026-01-10'), 100000);
  assert.throws(() => D.prorateAnnual(100, '2026-02-01', '2026-01-01'));
});
test('installment status transitions with grace days', () => {
  assert.equal(D.installmentStatus(1000, 1000, '2026-01-01', '2026-02-01'), 'paid');
  assert.equal(D.installmentStatus(1000, 0, '2026-02-01', '2026-01-15'), 'upcoming');
  assert.equal(D.installmentStatus(1000, 0, '2026-01-10', '2026-01-12', 5), 'due');
  assert.equal(D.installmentStatus(1000, 400, '2026-01-10', '2026-01-12', 5), 'partial');
  assert.equal(D.installmentStatus(1000, 400, '2026-01-01', '2026-01-20', 5), 'overdue');
});
test('late fee: disabled, flat, percent with cap, grace respected', () => {
  const base = { capMinor: 0, graceDays: 5 };
  assert.equal(D.lateFee(100000, '2026-01-01', '2026-02-01', { ...base, type: 'none', value: 10 }), 0);
  assert.equal(D.lateFee(100000, '2026-01-01', '2026-01-03', { ...base, type: 'percent', value: 10 }), 0);
  assert.equal(D.lateFee(100000, '2026-01-01', '2026-02-01', { ...base, type: 'flat', value: 5000 }), 5000);
  assert.equal(D.lateFee(100000, '2026-01-01', '2026-02-01', { type: 'percent', value: 10, capMinor: 3000, graceDays: 5 }), 3000);
  assert.equal(D.lateFee(0, '2026-01-01', '2026-02-01', { ...base, type: 'percent', value: 10 }), 0);
});
test('arrears aging buckets', () => {
  const a = D.arrearsAging([
    { dueDate: '2026-03-01', outstandingMinor: 100 }, { dueDate: '2026-01-20', outstandingMinor: 200 },
    { dueDate: '2025-12-20', outstandingMinor: 300 }, { dueDate: '2025-11-20', outstandingMinor: 400 },
    { dueDate: '2025-09-01', outstandingMinor: 500 }, { dueDate: '2025-09-01', outstandingMinor: 0 },
  ], '2026-02-01');
  assert.deepEqual([a.current, a.d1_30, a.d31_60, a.d61_90, a.d90plus, a.total], [100, 200, 300, 400, 500, 1500]);
});
test('collection and occupancy rates', () => {
  assert.equal(D.collectionRate(1000, 750), 75);
  assert.equal(D.collectionRate(0, 0), 0);
  assert.equal(D.occupancyRate(7, 10), 70);
});
test('property yield net and margin', () => {
  assert.deepEqual(D.propertyYield(100000, 25000), { netMinor: 75000, marginPct: 75 });
});
test('expiry windows 90/60/30/expired', () => {
  assert.equal(D.expiryWindow('2026-01-20', '2026-01-01').window, 'd30');
  assert.equal(D.expiryWindow('2026-02-20', '2026-01-01').window, 'd60');
  assert.equal(D.expiryWindow('2026-03-20', '2026-01-01').window, 'd90');
  assert.equal(D.expiryWindow('2026-12-31', '2026-01-01').window, 'later');
  assert.equal(D.expiryWindow('2025-12-31', '2026-01-01').window, 'expired');
});
test('renewal offer with escalation', () => {
  const o = D.renewalOffer(2400000, 5);
  assert.equal(o.newAnnualMinor, 2520000); assert.equal(o.increaseMinor, 120000); assert.equal(o.monthlyMinor, 210000);
  assert.throws(() => D.renewalOffer(100, -1));
});
test('deposit settlement refund and tenant-owed cases', () => {
  const s = D.depositSettlement(200000, [{ label: 'دهان', amountMinor: 30000 }], 50000);
  assert.equal(s.refundMinor, 120000); assert.equal(s.owedByTenantMinor, 0);
  const s2 = D.depositSettlement(100000, [{ label: 'أضرار', amountMinor: 80000 }], 50000);
  assert.equal(s2.refundMinor, -30000); assert.equal(s2.owedByTenantMinor, 30000);
});
test('maintenance SLA due dates and breach', () => {
  assert.equal(D.slaDue('urgent', '2026-01-01'), '2026-01-02');
  assert.equal(D.slaDue('low', '2026-01-01'), '2026-01-15');
  assert.equal(D.slaBreached('high', '2026-01-01', 'open', '2026-01-10'), true);
  assert.equal(D.slaBreached('high', '2026-01-01', 'done', '2026-01-10'), false);
});
test('cheque state machine allows only valid transitions', () => {
  assert.equal(D.chequeTransition('pending', 'deposited'), true);
  assert.equal(D.chequeTransition('deposited', 'bounced'), true);
  assert.equal(D.chequeTransition('bounced', 'replaced'), true);
  assert.equal(D.chequeTransition('cleared', 'bounced'), false);
  assert.equal(D.chequeTransition('pending', 'cleared'), false);
  assert.equal(D.chequeCountsAsPaid('bounced'), false);
  assert.equal(D.chequeCountsAsPaid(null), true);
});
test('arabic normalization and phone', () => {
  assert.equal(D.normalizeArabic('أحمد الخالديّة'), 'احمد الخالديه');
  assert.equal(D.normalizeArabic('شقة ١٠١'), 'شقه 101');
  assert.equal(D.normalizePhone('0599 100 001'), '+970599100001');
  assert.equal(D.normalizePhone('00970599100001'), '+970599100001');
});
test('overlap detection for leases', () => {
  assert.equal(D.overlaps('2026-01-01', '2026-12-31', '2026-06-01', '2027-05-31'), true);
  assert.equal(D.overlaps('2026-01-01', '2026-12-31', '2027-01-01', '2027-12-31'), false);
});
test('csv has BOM and escapes quotes', () => {
  const csv = D.toCsv([['الاسم', 'ملاحظة'], ['أحمد', 'قال "مرحبا"']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('"قال ""مرحبا"""'));
});
test('slugify and money formatting', () => {
  assert.equal(D.slugify('Sakan Homes!'), 'sakan-homes');
  assert.equal(D.slugify('سكن'), 'sakan');
  assert.ok(D.money(2400000, 'ILS').includes('24,000'));
});
test('schedule rejects non-positive rent', () => {
  assert.throws(() => D.leaseSchedule('2026-01-01', 0, 'monthly'));
});
