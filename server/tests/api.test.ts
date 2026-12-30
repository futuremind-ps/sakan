import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDemo } from '../src/seed.js';

let server: Server; let base = ''; let token = '';
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (method: string, path: string, body?: unknown, tok = token) => {
  const res = await fetch(base + path, { method,
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString('utf8'); let data: Any = {};
  try { data = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, data, text, bytes };
};
before(async () => {
  const db = openDb(':memory:'); seedDemo(db);
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const login = await call('POST', '/api/auth/login', { email: 'demo@sakan.app', password: 'demo1234' }, '');
  token = login.data.token;
});
after(() => server.close());

test('health + demo login + wrong password rejected', async () => {
  assert.equal((await call('GET', '/api/health', undefined, '')).status, 200);
  assert.ok(token);
  assert.equal((await call('POST', '/api/auth/login', { email: 'demo@sakan.app', password: 'wrong' }, '')).status, 401);
  assert.equal((await call('GET', '/api/dashboard', undefined, '')).status, 401);
});
test('seed shape: 3 properties, 10 units, occupancy 70%, arrears + bounced cheque', async () => {
  const d = await call('GET', '/api/dashboard');
  assert.equal(d.data.properties, 3); assert.equal(d.data.units, 10);
  assert.equal(d.data.occupied, 7); assert.equal(d.data.occupancyRate, 70);
  assert.ok(d.data.arrearsMinor > 0);
  assert.equal(d.data.bouncedCheques.length, 1);
  assert.ok(d.data.expiring.length >= 1);
  assert.ok(d.data.openMaintenance.length >= 3);
});
test('properties include units and yield', async () => {
  const d = await call('GET', '/api/properties');
  assert.equal(d.data.properties.length, 3);
  assert.equal(d.data.properties.reduce((s: number, p: Any) => s + p.units.length, 0), 10);
  assert.ok(d.data.properties[0].yield);
});
test('tenant arabic search', async () => {
  const d = await call('GET', '/api/tenants?q=' + encodeURIComponent('احمد'));
  assert.equal(d.data.tenants.length, 1);
  assert.equal(d.data.tenants[0].name, 'أحمد الخالدي');
});
test('create property/unit/tenant/lease lifecycle with schedule', async () => {
  const p = await call('POST', '/api/properties', { name: 'عمارة الاختبار', city: 'نابلس' });
  assert.equal(p.status, 201);
  const u = await call('POST', '/api/units', { propertyId: p.data.property.id, name: 'شقة 1', rooms: 3, askingRentMinor: 1200000 });
  const t = await call('POST', '/api/tenants', { name: 'مستأجر اختبار', phone: '0599200001' });
  const l = await call('POST', '/api/leases', { unitId: u.data.unit.id, tenantId: t.data.tenant.id,
    startDate: '2026-01-31', annualRentMinor: 1200001, depositMinor: 100000, frequency: 'quarterly', installmentsCount: 4, escalationPct: 5 });
  assert.equal(l.status, 201);
  assert.equal(l.data.lease.installments.length, 4);
  assert.equal(l.data.lease.installments.reduce((s: number, i: Any) => s + i.amount_minor, 0), 1200001);
  assert.equal(l.data.lease.end_date, '2027-01-30');
  const units = await call('GET', '/api/units');
  assert.equal(units.data.units.find((x: Any) => x.id === u.data.unit.id).status, 'occupied');
});
test('overlapping active lease on same unit rejected', async () => {
  const leases = await call('GET', '/api/leases?status=active');
  const first = leases.data.leases[0];
  const tenants = await call('GET', '/api/tenants');
  const r = await call('POST', '/api/leases', { unitId: first.unit_id, tenantId: tenants.data.tenants[0].id,
    startDate: first.start_date, annualRentMinor: 100000, frequency: 'monthly' });
  assert.equal(r.status, 400);
});
test('payment allocation oldest-first + receipt QR', async () => {
  const leases = await call('GET', '/api/leases?status=active');
  const target = leases.data.leases.find((l: Any) => l.code === 'SK-DEMO04');
  const beforeBal = target.balanceMinor;
  const pay = await call('POST', `/api/leases/${target.id}/payments`,
    { amountMinor: 450000, method: 'transfer', paidDate: new Date().toISOString().slice(0, 10) });
  assert.equal(pay.status, 201);
  assert.equal(pay.data.lease.balanceMinor, beforeBal - 450000);
  const receipt = await call('GET', `/api/payments/${pay.data.payment.id}/receipt`);
  assert.ok(receipt.data.qr.startsWith('data:image/png'));
  assert.equal(receipt.data.receipt.receipt_code, pay.data.payment.receipt_code);
});
test('cheque lifecycle: pending->deposited->bounced stops counting, invalid transition rejected', async () => {
  const leases = await call('GET', '/api/leases?status=active');
  const target = leases.data.leases.find((l: Any) => l.code === 'SK-DEMO05');
  const pay = await call('POST', `/api/leases/${target.id}/payments`,
    { amountMinor: 100000, method: 'cheque', chequeNumber: '777', bank: 'بنك', paidDate: '2026-01-01' });
  const id = pay.data.payment.id;
  assert.equal((await call('PATCH', `/api/payments/${id}/cheque`, { status: 'cleared' })).status, 400);
  assert.equal((await call('PATCH', `/api/payments/${id}/cheque`, { status: 'deposited' })).status, 200);
  const collectedBefore = (await call('GET', `/api/leases/${target.id}`)).data.lease.collectedMinor;
  assert.equal((await call('PATCH', `/api/payments/${id}/cheque`, { status: 'bounced' })).status, 200);
  const collectedAfter = (await call('GET', `/api/leases/${target.id}`)).data.lease.collectedMinor;
  assert.equal(collectedBefore - collectedAfter, 100000);
});
test('documents checklist updates', async () => {
  const leases = await call('GET', '/api/leases');
  const id = leases.data.leases[0].id;
  const r = await call('PUT', `/api/leases/${id}/documents`, { idCopy: true, contract: true, keys: true, cheques: true, depositReceipt: true });
  assert.equal(r.data.lease.documents.keys, true);
});
test('renewal creates new lease with escalation, old marked renewed', async () => {
  const leases = await call('GET', '/api/leases?status=active');
  const expiring = leases.data.leases.find((l: Any) => l.code === 'SK-DEMO02');
  const r = await call('POST', `/api/leases/${expiring.id}/renew`, {});
  assert.equal(r.status, 201);
  assert.equal(r.data.lease.annual_rent_minor, Math.round(expiring.annual_rent_minor * 1.05));
  const old = await call('GET', `/api/leases/${expiring.id}`);
  assert.equal(old.data.lease.status, 'renewed');
});
test('termination settles deposit and frees unit', async () => {
  const leases = await call('GET', '/api/leases?status=active');
  const target = leases.data.leases.find((l: Any) => l.code === 'SK-DEMO07');
  const r = await call('POST', `/api/leases/${target.id}/terminate`,
    { deductions: [{ label: 'دهان', amountMinor: 20000 }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.lease.status, 'terminated');
  assert.ok('refundMinor' in r.data.settlement);
  const units = await call('GET', '/api/units');
  assert.equal(units.data.units.find((u: Any) => u.id === target.unit_id).status, 'vacant');
  assert.equal((await call('POST', `/api/leases/${target.id}/terminate`, {})).status, 409);
});
test('maintenance create/update with cost creates expense', async () => {
  const units = await call('GET', '/api/units');
  const m = await call('POST', '/api/maintenance', { unitId: units.data.units[0].id, title: 'تسريب اختبار', priority: 'urgent' });
  assert.equal(m.status, 201); assert.ok(m.data.ticket.due_date);
  const expensesBefore = (await call('GET', '/api/expenses')).data.expenses.length;
  const done = await call('PUT', `/api/maintenance/${m.data.ticket.id}`,
    { ...m.data.ticket, status: 'done', costMinor: 15000 });
  assert.equal(done.data.ticket.status, 'done');
  assert.equal((await call('GET', '/api/expenses')).data.expenses.length, expensesBefore + 1);
});
test('tenant portal privacy: correct phone+code only, generic 404 otherwise', async () => {
  const ok = await call('POST', '/api/public/tenant/sakan', { phone: '0599100001', code: 'SK-DEMO01' }, '');
  assert.equal(ok.status, 200);
  assert.equal(ok.data.lease.code, 'SK-DEMO01');
  assert.ok(ok.data.lease.installments.length > 0);
  assert.equal((await call('POST', '/api/public/tenant/sakan', { phone: '0599000000', code: 'SK-DEMO01' }, '')).status, 404);
  assert.equal((await call('POST', '/api/public/tenant/sakan', { phone: '0599100001', code: 'SK-DEMO02' }, '')).status, 404);
  assert.equal((await call('POST', '/api/public/tenant/nope', { phone: '0599100001', code: 'SK-DEMO01' }, '')).status, 404);
});
test('tenant submits maintenance via portal', async () => {
  const r = await call('POST', '/api/public/tenant/sakan/maintenance',
    { phone: '0599100001', code: 'SK-DEMO01', title: 'باب لا يغلق', priority: 'high' }, '');
  assert.equal(r.status, 201);
  const list = await call('GET', '/api/maintenance');
  assert.ok(list.data.tickets.some((t: Any) => t.title === 'باب لا يغلق' && t.reported_by === 'tenant'));
});
test('rent roll CSV has BOM and lease rows', async () => {
  const r = await call('GET', '/api/reports/rent-roll.csv');
  assert.equal(r.status, 200);
  assert.deepEqual([...r.bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(r.text.includes('SK-DEMO01'));
});
test('settings late fee can be disabled; arrears reminders logged', async () => {
  const s = await call('PUT', '/api/settings', { name: 'إدارة سكن التجريبية', currency: 'ILS', lateFeeType: 'none', graceDays: 5 });
  assert.equal(s.data.user.late_fee_type, 'none');
  const leases = await call('GET', '/api/leases?status=active');
  const withArrears = leases.data.leases.find((l: Any) => l.arrearsMinor > 0);
  if (withArrears) {
    const detail = await call('GET', `/api/leases/${withArrears.id}`);
    assert.ok(detail.data.lease.installments.every((i: Any) => i.lateFeeMinor === 0));
  }
  const rem = await call('POST', '/api/reminders/arrears', {});
  assert.ok(rem.data.sent >= 0);
  assert.ok((await call('GET', '/api/notifications')).data.notifications.length > 0);
  assert.ok((await call('GET', '/api/audit')).data.audit.length > 0);
});
test('owner isolation: second account sees nothing of the first', async () => {
  const reg = await call('POST', '/api/auth/register',
    { name: 'مالك آخر', email: 'other@example.com', password: 'secret1' }, '');
  assert.equal(reg.status, 201);
  const tok2 = reg.data.token;
  assert.equal((await call('GET', '/api/properties', undefined, tok2)).data.properties.length, 0);
  assert.equal((await call('GET', '/api/leases', undefined, tok2)).data.leases.length, 0);
  const leases = await call('GET', '/api/leases');
  assert.equal((await call('GET', `/api/leases/${leases.data.leases[0].id}`, undefined, tok2)).status, 404);
  assert.equal((await call('POST', '/api/auth/register',
    { name: 'مكرر', email: 'demo@sakan.app', password: 'secret1' }, '')).status, 409);
});
