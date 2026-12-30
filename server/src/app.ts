import express, { type Response } from 'express';
import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { audit, notify, type Db } from './db.js';
import { hashPassword, requireAuth, signToken, verifyPassword, type AuthedRequest } from './auth.js';
import * as D from './domain.js';

type Row = Record<string, unknown>;
const today = () => new Date().toISOString().slice(0, 10);
const code = (p: string) => p + '-' + randomBytes(3).toString('hex').toUpperCase();
const str = (v: unknown, d = '') => (typeof v === 'string' ? v.trim() : d);
const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const int = (v: unknown, d = 0) => Math.trunc(typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : num(v, d));

export function createApp(db: Db) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const get = (sql: string, ...p: unknown[]) => db.prepare(sql).get(...(p as never[])) as Row | undefined;
  const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(...(p as never[])) as Row[];
  const run = (sql: string, ...p: unknown[]) => db.prepare(sql).run(...(p as never[]));
  const err = (res: Response, status: number, message: string) => res.status(status).json({ error: message });
  const owner = (req: AuthedRequest) => req.ownerId as number;
  const userRow = (id: number) => get('SELECT id,name,email,slug,city,currency,late_fee_type,late_fee_value,late_fee_cap,grace_days FROM users WHERE id=?', id);
  const lateCfg = (id: number): D.LateFeeConfig => {
    const u = userRow(id) as Row;
    return { type: (u.late_fee_type as D.LateFeeConfig['type']) || 'none', value: int(u.late_fee_value), capMinor: int(u.late_fee_cap), graceDays: int(u.grace_days, 5) };
  };

  function leaseCollected(leaseId: number): number {
    const rows = all('SELECT amount_minor, cheque_status FROM payments WHERE lease_id=? AND voided=0', leaseId);
    return rows.filter((r) => D.chequeCountsAsPaid(r.cheque_status as D.ChequeStatus | null)).reduce((s, r) => s + int(r.amount_minor), 0);
  }
  function installmentsOf(lease: Row, ownerId: number): (Row & { paidMinor: number; outstandingMinor: number; status: D.InstallmentStatus; lateFeeMinor: number; daysLate: number })[] {
    const cfg = lateCfg(ownerId); const t = today();
    let remaining = leaseCollected(int(lease.id));
    return all('SELECT * FROM installments WHERE lease_id=? ORDER BY seq', lease.id).map((i) => {
      const amount = int(i.amount_minor); const paid = Math.min(amount, Math.max(0, remaining)); remaining -= paid;
      const outstanding = amount - paid;
      return { ...i, paidMinor: paid, outstandingMinor: outstanding,
        status: D.installmentStatus(amount, paid, String(i.due_date), t, cfg.graceDays),
        lateFeeMinor: D.lateFee(outstanding, String(i.due_date), t, cfg),
        daysLate: Math.max(0, D.diffDays(String(i.due_date), t)) };
    });
  }
  function leaseView(lease: Row, ownerId: number, full = false) {
    const inst = installmentsOf(lease, ownerId);
    const collected = inst.reduce((s, i) => s + i.paidMinor, 0);
    const due = inst.filter((i) => String(i.due_date) <= today()).reduce((s, i) => s + int(i.amount_minor), 0);
    const arrears = inst.filter((i) => i.status === 'overdue').reduce((s, i) => s + i.outstandingMinor, 0);
    const exp = D.expiryWindow(String(lease.end_date), today());
    const base: Row = { ...lease, documents: JSON.parse(String(lease.documents_json || '{}')),
      termination: lease.termination_json ? JSON.parse(String(lease.termination_json)) : null,
      collectedMinor: collected, balanceMinor: int(lease.annual_rent_minor) - collected,
      arrearsMinor: arrears, collectionRate: D.collectionRate(due, Math.min(collected, due)),
      expiryWindow: exp.window, daysLeft: exp.daysLeft,
      renewal: D.renewalOffer(int(lease.annual_rent_minor), num(lease.escalation_pct)) };
    if (full) {
      base.installments = inst;
      base.payments = all('SELECT * FROM payments WHERE lease_id=? ORDER BY paid_date DESC, id DESC', lease.id);
      base.aging = D.arrearsAging(inst.map((i) => ({ dueDate: String(i.due_date), outstandingMinor: i.outstandingMinor })), today());
    }
    return base;
  }
  const leaseJoined = (id: number, ownerId: number) => get(
    `SELECT l.*, u.name AS unit_name, u.status AS unit_status, p.name AS property_name, p.city, p.area,
     t.name AS tenant_name, t.phone AS tenant_phone FROM leases l
     JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id JOIN tenants t ON t.id=l.tenant_id
     WHERE l.id=? AND l.owner_id=?`, id, ownerId);

  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'sakan', version: '0.1.0' }));

  app.post('/api/auth/register', (req, res) => {
    const name = str(req.body?.name), email = str(req.body?.email).toLowerCase(), password = str(req.body?.password);
    if (!name || !email.includes('@') || password.length < 6) return err(res, 400, 'الاسم والبريد وكلمة مرور من 6 أحرف على الأقل مطلوبة');
    if (get('SELECT id FROM users WHERE email=?', email)) return err(res, 409, 'البريد مسجل مسبقًا');
    let slug = D.slugify(str(req.body?.slug) || email.split('@')[0]);
    if (get('SELECT id FROM users WHERE slug=?', slug)) slug = slug + '-' + randomBytes(2).toString('hex');
    const r = run('INSERT INTO users (name,email,password_hash,slug,city,currency) VALUES (?,?,?,?,?,?)',
      name, email, hashPassword(password), slug, str(req.body?.city), str(req.body?.currency, 'ILS') || 'ILS');
    const id = Number(r.lastInsertRowid);
    res.status(201).json({ token: signToken(id), user: userRow(id) });
  });
  app.post('/api/auth/login', (req, res) => {
    const u = get('SELECT * FROM users WHERE email=?', str(req.body?.email).toLowerCase());
    if (!u || !verifyPassword(str(req.body?.password), String(u.password_hash))) return err(res, 401, 'بيانات الدخول غير صحيحة');
    res.json({ token: signToken(int(u.id)), user: userRow(int(u.id)) });
  });

  const auth = requireAuth(db);
  app.get('/api/me', auth, (req: AuthedRequest, res) => res.json({ user: userRow(owner(req)) }));
  app.put('/api/settings', auth, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const type = ['none', 'flat', 'percent'].includes(b.lateFeeType) ? b.lateFeeType : 'none';
    run('UPDATE users SET name=?,city=?,currency=?,late_fee_type=?,late_fee_value=?,late_fee_cap=?,grace_days=? WHERE id=?',
      str(b.name) || String(userRow(owner(req))?.name), str(b.city), str(b.currency, 'ILS') || 'ILS',
      type, Math.max(0, int(b.lateFeeValue)), Math.max(0, int(b.lateFeeCap)), Math.max(0, int(b.graceDays, 5)), owner(req));
    audit(db, owner(req), 'settings.update'); res.json({ user: userRow(owner(req)) });
  });

  app.get('/api/dashboard', auth, (req: AuthedRequest, res) => {
    const o = owner(req); const t = today();
    const units = all('SELECT * FROM units WHERE owner_id=?', o);
    const leases = all(`SELECT l.*, u.name unit_name, p.name property_name, tn.name tenant_name FROM leases l
      JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id JOIN tenants tn ON tn.id=l.tenant_id
      WHERE l.owner_id=? AND l.status='active' ORDER BY l.end_date`, o).map((l) => leaseView(l, o));
    const dueThisMonth = all(`SELECT COALESCE(SUM(i.amount_minor),0) s FROM installments i JOIN leases l ON l.id=i.lease_id
      WHERE i.owner_id=? AND substr(i.due_date,1,7)=? AND l.status='active'`, o, t.slice(0, 7))[0];
    const collectedMonth = all(`SELECT amount_minor, cheque_status FROM payments WHERE owner_id=? AND voided=0 AND substr(paid_date,1,7)=?`, o, t.slice(0, 7))
      .filter((r) => D.chequeCountsAsPaid(r.cheque_status as D.ChequeStatus | null)).reduce((s, r) => s + int(r.amount_minor), 0);
    const expenses = int(all('SELECT COALESCE(SUM(amount_minor),0) s FROM expenses WHERE owner_id=?', o)[0].s);
    const collectedAll = leases.reduce((s, l) => s + int(l.collectedMinor), 0);
    res.json({
      properties: all('SELECT COUNT(*) c FROM properties WHERE owner_id=?', o)[0].c,
      units: units.length, occupied: units.filter((u) => u.status === 'occupied').length,
      vacant: units.filter((u) => u.status === 'vacant').length,
      occupancyRate: D.occupancyRate(units.filter((u) => u.status === 'occupied').length, units.length),
      activeLeases: leases.length, dueThisMonthMinor: int(dueThisMonth.s), collectedThisMonthMinor: collectedMonth,
      arrearsMinor: leases.reduce((s, l) => s + int(l.arrearsMinor), 0),
      arrearsLeases: leases.filter((l) => int(l.arrearsMinor) > 0),
      expiring: leases.filter((l) => ['expired', 'd30', 'd60', 'd90'].includes(String(l.expiryWindow))),
      openMaintenance: all("SELECT m.*, u.name unit_name FROM maintenance m JOIN units u ON u.id=m.unit_id WHERE m.owner_id=? AND m.status IN ('open','in_progress') ORDER BY m.due_date", o)
        .map((m) => ({ ...m, breached: D.slaBreached(m.priority as D.Priority, String(m.created_at), String(m.status), t) })),
      bouncedCheques: all("SELECT p.*, l.code lease_code FROM payments p JOIN leases l ON l.id=p.lease_id WHERE p.owner_id=? AND p.cheque_status='bounced' AND p.voided=0", o),
      yield: D.propertyYield(collectedAll, expenses), expensesMinor: expenses,
    });
  });

  // Properties & units
  app.get('/api/properties', auth, (req: AuthedRequest, res) => {
    const o = owner(req);
    res.json({ properties: all('SELECT * FROM properties WHERE owner_id=? ORDER BY name', o).map((p) => {
      const units = all('SELECT * FROM units WHERE property_id=? AND owner_id=? ORDER BY floor,name', p.id, o);
      const collected = all(`SELECT pay.amount_minor, pay.cheque_status FROM payments pay JOIN leases l ON l.id=pay.lease_id
        JOIN units u ON u.id=l.unit_id WHERE u.property_id=? AND pay.owner_id=? AND pay.voided=0`, p.id, o)
        .filter((r) => D.chequeCountsAsPaid(r.cheque_status as D.ChequeStatus | null)).reduce((s, r) => s + int(r.amount_minor), 0);
      const expenses = int(all('SELECT COALESCE(SUM(amount_minor),0) s FROM expenses WHERE property_id=? AND owner_id=?', p.id, o)[0].s);
      return { ...p, units, occupancyRate: D.occupancyRate(units.filter((u) => u.status === 'occupied').length, units.length),
        collectedMinor: collected, expensesMinor: expenses, yield: D.propertyYield(collected, expenses) };
    }) });
  });
  app.post('/api/properties', auth, (req: AuthedRequest, res) => {
    if (!str(req.body?.name)) return err(res, 400, 'اسم العقار مطلوب');
    const r = run('INSERT INTO properties (owner_id,name,city,area,address,notes) VALUES (?,?,?,?,?,?)',
      owner(req), str(req.body.name), str(req.body.city), str(req.body.area), str(req.body.address), str(req.body.notes));
    audit(db, owner(req), 'property.create', str(req.body.name));
    res.status(201).json({ property: get('SELECT * FROM properties WHERE id=?', Number(r.lastInsertRowid)) });
  });
  app.put('/api/properties/:id', auth, (req: AuthedRequest, res) => {
    const p = get('SELECT * FROM properties WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!p) return err(res, 404, 'العقار غير موجود');
    run('UPDATE properties SET name=?,city=?,area=?,address=?,notes=? WHERE id=?',
      str(req.body?.name) || p.name, str(req.body?.city), str(req.body?.area), str(req.body?.address), str(req.body?.notes), p.id);
    res.json({ property: get('SELECT * FROM properties WHERE id=?', p.id) });
  });
  app.delete('/api/properties/:id', auth, (req: AuthedRequest, res) => {
    const p = get('SELECT * FROM properties WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!p) return err(res, 404, 'العقار غير موجود');
    if (all('SELECT id FROM units WHERE property_id=?', p.id).length) return err(res, 409, 'لا يمكن حذف عقار فيه وحدات');
    run('DELETE FROM properties WHERE id=?', p.id); res.json({ ok: true });
  });
  app.get('/api/units', auth, (req: AuthedRequest, res) => {
    res.json({ units: all(`SELECT u.*, p.name property_name FROM units u JOIN properties p ON p.id=u.property_id
      WHERE u.owner_id=? ORDER BY p.name,u.floor,u.name`, owner(req)) });
  });
  app.post('/api/units', auth, (req: AuthedRequest, res) => {
    const b = req.body || {};
    if (!get('SELECT id FROM properties WHERE id=? AND owner_id=?', int(b.propertyId), owner(req))) return err(res, 400, 'العقار غير موجود');
    if (!str(b.name)) return err(res, 400, 'اسم الوحدة مطلوب');
    const status = ['vacant', 'occupied', 'maintenance'].includes(b.status) ? b.status : 'vacant';
    const r = run(`INSERT INTO units (owner_id,property_id,name,floor,rooms,baths,area_sqm,asking_rent_minor,status,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, owner(req), int(b.propertyId), str(b.name), int(b.floor), num(b.rooms), int(b.baths, 1),
      num(b.areaSqm), Math.max(0, int(b.askingRentMinor)), status, str(b.notes));
    audit(db, owner(req), 'unit.create', str(b.name));
    res.status(201).json({ unit: get('SELECT * FROM units WHERE id=?', Number(r.lastInsertRowid)) });
  });
  app.put('/api/units/:id', auth, (req: AuthedRequest, res) => {
    const u = get('SELECT * FROM units WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!u) return err(res, 404, 'الوحدة غير موجودة');
    const b = req.body || {};
    const status = ['vacant', 'occupied', 'maintenance'].includes(b.status) ? b.status : u.status;
    run('UPDATE units SET name=?,floor=?,rooms=?,baths=?,area_sqm=?,asking_rent_minor=?,status=?,notes=? WHERE id=?',
      str(b.name) || u.name, int(b.floor, int(u.floor)), num(b.rooms, num(u.rooms)), int(b.baths, int(u.baths)),
      num(b.areaSqm, num(u.area_sqm)), Math.max(0, int(b.askingRentMinor, int(u.asking_rent_minor))), status, str(b.notes), u.id);
    res.json({ unit: get('SELECT * FROM units WHERE id=?', u.id) });
  });
  app.delete('/api/units/:id', auth, (req: AuthedRequest, res) => {
    const u = get('SELECT * FROM units WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!u) return err(res, 404, 'الوحدة غير موجودة');
    if (all('SELECT id FROM leases WHERE unit_id=?', u.id).length) return err(res, 409, 'لا يمكن حذف وحدة لها عقود');
    run('DELETE FROM units WHERE id=?', u.id); res.json({ ok: true });
  });

  // Tenants
  app.get('/api/tenants', auth, (req: AuthedRequest, res) => {
    const q = D.normalizeArabic(str(req.query.q as string));
    const rows = all('SELECT * FROM tenants WHERE owner_id=? ORDER BY name', owner(req))
      .filter((t) => !q || D.normalizeArabic(String(t.name)).includes(q) || String(t.phone_norm).includes(q));
    res.json({ tenants: rows.map((t) => ({ ...t,
      leases: all('SELECT id,code,status,end_date FROM leases WHERE tenant_id=? ORDER BY start_date DESC', t.id) })) });
  });
  app.post('/api/tenants', auth, (req: AuthedRequest, res) => {
    const b = req.body || {}; if (!str(b.name)) return err(res, 400, 'اسم المستأجر مطلوب');
    const r = run('INSERT INTO tenants (owner_id,name,phone,phone_norm,email,id_last4,notes) VALUES (?,?,?,?,?,?,?)',
      owner(req), str(b.name), str(b.phone), D.normalizePhone(str(b.phone)), str(b.email),
      str(b.idLast4).slice(-4), str(b.notes));
    audit(db, owner(req), 'tenant.create', str(b.name));
    res.status(201).json({ tenant: get('SELECT * FROM tenants WHERE id=?', Number(r.lastInsertRowid)) });
  });
  app.put('/api/tenants/:id', auth, (req: AuthedRequest, res) => {
    const t = get('SELECT * FROM tenants WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!t) return err(res, 404, 'المستأجر غير موجود');
    const b = req.body || {};
    run('UPDATE tenants SET name=?,phone=?,phone_norm=?,email=?,id_last4=?,notes=? WHERE id=?',
      str(b.name) || t.name, str(b.phone), D.normalizePhone(str(b.phone)), str(b.email), str(b.idLast4).slice(-4), str(b.notes), t.id);
    res.json({ tenant: get('SELECT * FROM tenants WHERE id=?', t.id) });
  });
  app.delete('/api/tenants/:id', auth, (req: AuthedRequest, res) => {
    const t = get('SELECT * FROM tenants WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!t) return err(res, 404, 'المستأجر غير موجود');
    if (all('SELECT id FROM leases WHERE tenant_id=?', t.id).length) return err(res, 409, 'لا يمكن حذف مستأجر له عقود');
    run('DELETE FROM tenants WHERE id=?', t.id); res.json({ ok: true });
  });

  // Leases
  function createLease(o: number, b: Row, renewedFrom: number | null = null): Row | { error: string } {
    const unit = get('SELECT * FROM units WHERE id=? AND owner_id=?', int(b.unitId), o);
    const tenant = get('SELECT * FROM tenants WHERE id=? AND owner_id=?', int(b.tenantId), o);
    if (!unit) return { error: 'الوحدة غير موجودة' };
    if (!tenant) return { error: 'المستأجر غير موجود' };
    const start = str(b.startDate); const annual = int(b.annualRentMinor);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || annual <= 0) return { error: 'تاريخ البدء والأجرة السنوية مطلوبان' };
    const end = str(b.endDate) || D.leaseEndDate(start, int(b.termMonths, 12) || 12);
    if (end <= start) return { error: 'تاريخ النهاية يجب أن يكون بعد البدء' };
    const clash = all("SELECT * FROM leases WHERE unit_id=? AND status='active'", unit.id)
      .some((l) => D.overlaps(start, end, String(l.start_date), String(l.end_date)));
    if (clash) return { error: 'يوجد عقد نشط متداخل على هذه الوحدة في نفس الفترة' };
    const frequency = (['monthly', 'quarterly', 'semiannual', 'annual'].includes(String(b.frequency)) ? b.frequency : 'monthly') as D.Frequency;
    const count = int(b.installmentsCount) || D.FREQ_DEFAULT_COUNT[frequency];
    let schedule: D.ScheduleItem[];
    try { schedule = D.leaseSchedule(start, annual, frequency, count); } catch (e) { return { error: (e as Error).message }; }
    let leaseCode = code('SK'); while (get('SELECT id FROM leases WHERE code=?', leaseCode)) leaseCode = code('SK');
    const docs = (b.documents && typeof b.documents === 'object') ? b.documents : {};
    const r = run(`INSERT INTO leases (owner_id,code,unit_id,tenant_id,start_date,end_date,annual_rent_minor,deposit_minor,
      frequency,installments_count,escalation_pct,documents_json,renewed_from_id,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      o, leaseCode, unit.id, tenant.id, start, end, annual, Math.max(0, int(b.depositMinor)), frequency, count,
      num(b.escalationPct), JSON.stringify(docs), renewedFrom, str(b.notes));
    const id = Number(r.lastInsertRowid);
    for (const s of schedule) run('INSERT INTO installments (owner_id,lease_id,seq,due_date,amount_minor) VALUES (?,?,?,?,?)', o, id, s.seq, s.dueDate, s.amountMinor);
    run("UPDATE units SET status='occupied' WHERE id=?", unit.id);
    audit(db, o, renewedFrom ? 'lease.renew' : 'lease.create', leaseCode);
    notify(db, o, String(tenant.phone), `تم إنشاء عقد إيجار ${leaseCode} للوحدة ${unit.name} — الأجرة السنوية ${D.money(annual)}`);
    return leaseJoined(id, o) as Row;
  }
  app.get('/api/leases', auth, (req: AuthedRequest, res) => {
    const o = owner(req); const status = str(req.query.status as string);
    const rows = all(`SELECT l.*, u.name unit_name, p.name property_name, t.name tenant_name, t.phone tenant_phone
      FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id JOIN tenants t ON t.id=l.tenant_id
      WHERE l.owner_id=? ${status ? 'AND l.status=?' : ''} ORDER BY l.end_date`, ...(status ? [o, status] : [o]));
    res.json({ leases: rows.map((l) => leaseView(l, o)) });
  });
  app.post('/api/leases', auth, (req: AuthedRequest, res) => {
    const result = createLease(owner(req), req.body || {});
    if ('error' in result) return err(res, 400, String(result.error));
    res.status(201).json({ lease: leaseView(result, owner(req), true) });
  });
  app.get('/api/leases/:id', auth, (req: AuthedRequest, res) => {
    const l = leaseJoined(int(req.params.id), owner(req));
    if (!l) return err(res, 404, 'العقد غير موجود');
    res.json({ lease: leaseView(l, owner(req), true) });
  });
  app.put('/api/leases/:id/documents', auth, (req: AuthedRequest, res) => {
    const l = get('SELECT * FROM leases WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!l) return err(res, 404, 'العقد غير موجود');
    const docs = { idCopy: !!req.body?.idCopy, contract: !!req.body?.contract, keys: !!req.body?.keys,
      cheques: !!req.body?.cheques, depositReceipt: !!req.body?.depositReceipt };
    run('UPDATE leases SET documents_json=? WHERE id=?', JSON.stringify(docs), l.id);
    audit(db, owner(req), 'lease.documents', String(l.code));
    res.json({ lease: leaseView(leaseJoined(int(l.id), owner(req)) as Row, owner(req), true) });
  });
  app.post('/api/leases/:id/renew', auth, (req: AuthedRequest, res) => {
    const l = get('SELECT * FROM leases WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!l) return err(res, 404, 'العقد غير موجود');
    const offer = D.renewalOffer(int(l.annual_rent_minor), num(req.body?.escalationPct, num(l.escalation_pct)));
    const result = createLease(owner(req), {
      unitId: l.unit_id, tenantId: l.tenant_id,
      startDate: str(req.body?.startDate) || D.addDays(String(l.end_date), 1),
      annualRentMinor: int(req.body?.annualRentMinor) || offer.newAnnualMinor,
      depositMinor: int(req.body?.depositMinor, int(l.deposit_minor)),
      frequency: str(req.body?.frequency) || l.frequency,
      installmentsCount: int(req.body?.installmentsCount) || int(l.installments_count),
      escalationPct: num(req.body?.escalationPct, num(l.escalation_pct)),
      documents: JSON.parse(String(l.documents_json || '{}')),
    }, int(l.id));
    if ('error' in result) return err(res, 400, String(result.error));
    run("UPDATE leases SET status='renewed' WHERE id=? AND status='active'", l.id);
    res.status(201).json({ lease: leaseView(result, owner(req), true), offer });
  });
  app.post('/api/leases/:id/terminate', auth, (req: AuthedRequest, res) => {
    const l = leaseJoined(int(req.params.id), owner(req));
    if (!l) return err(res, 404, 'العقد غير موجود');
    if (l.status === 'terminated') return err(res, 409, 'العقد منتهٍ أصلًا');
    const view = leaseView(l, owner(req), true);
    const deductions = Array.isArray(req.body?.deductions)
      ? req.body.deductions.map((d: Row) => ({ label: str(d.label, 'خصم'), amountMinor: Math.max(0, int(d.amountMinor)) })) : [];
    const unpaidDue = (view.installments as Row[]).filter((i) => String(i.due_date) <= today())
      .reduce((s, i) => s + int(i.outstandingMinor), 0);
    const settlement = D.depositSettlement(int(l.deposit_minor), deductions, req.body?.deductUnpaid === false ? 0 : unpaidDue);
    const termination = { date: str(req.body?.date) || today(), reason: str(req.body?.reason), deductions, settlement };
    run("UPDATE leases SET status='terminated', termination_json=? WHERE id=?", JSON.stringify(termination), l.id);
    run("UPDATE units SET status='vacant' WHERE id=?", l.unit_id);
    audit(db, owner(req), 'lease.terminate', String(l.code));
    res.json({ lease: leaseView(leaseJoined(int(l.id), owner(req)) as Row, owner(req), true), settlement });
  });

  // Payments & cheques
  app.post('/api/leases/:id/payments', auth, (req: AuthedRequest, res) => {
    const o = owner(req); const l = get('SELECT * FROM leases WHERE id=? AND owner_id=?', int(req.params.id), o);
    if (!l) return err(res, 404, 'العقد غير موجود');
    const b = req.body || {}; const amount = int(b.amountMinor);
    if (amount <= 0) return err(res, 400, 'المبلغ يجب أن يكون أكبر من صفر');
    const method = ['cash', 'transfer', 'cheque'].includes(b.method) ? b.method : 'cash';
    let receipt = code('RC'); while (get('SELECT id FROM payments WHERE receipt_code=?', receipt)) receipt = code('RC');
    const r = run(`INSERT INTO payments (owner_id,lease_id,installment_id,amount_minor,paid_date,method,cheque_number,bank,cheque_date,cheque_status,receipt_code,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, o, l.id, int(b.installmentId) || null, amount,
      str(b.paidDate) || today(), method, str(b.chequeNumber), str(b.bank), str(b.chequeDate),
      method === 'cheque' ? 'pending' : null, receipt, str(b.notes));
    audit(db, o, 'payment.record', `${l.code} ${D.money(amount)} ${method}`);
    res.status(201).json({ payment: get('SELECT * FROM payments WHERE id=?', Number(r.lastInsertRowid)),
      lease: leaseView(leaseJoined(int(l.id), o) as Row, o, true) });
  });
  app.post('/api/payments/:id/void', auth, (req: AuthedRequest, res) => {
    const p = get('SELECT * FROM payments WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!p) return err(res, 404, 'الدفعة غير موجودة');
    run('UPDATE payments SET voided=1 WHERE id=?', p.id);
    audit(db, owner(req), 'payment.void', String(p.receipt_code));
    res.json({ ok: true });
  });
  app.patch('/api/payments/:id/cheque', auth, (req: AuthedRequest, res) => {
    const p = get('SELECT * FROM payments WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!p || p.method !== 'cheque') return err(res, 404, 'الشيك غير موجود');
    const to = str(req.body?.status) as D.ChequeStatus;
    if (!D.chequeTransition(p.cheque_status as D.ChequeStatus, to))
      return err(res, 400, `لا يمكن نقل الشيك من ${p.cheque_status} إلى ${to}`);
    run('UPDATE payments SET cheque_status=? WHERE id=?', to, p.id);
    audit(db, owner(req), 'cheque.' + to, String(p.cheque_number));
    if (to === 'bounced') notify(db, owner(req), '', `شيك مرتجع رقم ${p.cheque_number} بقيمة ${D.money(int(p.amount_minor))}`);
    res.json({ payment: get('SELECT * FROM payments WHERE id=?', p.id) });
  });
  app.get('/api/payments/:id/receipt', auth, async (req: AuthedRequest, res) => {
    const p = get(`SELECT pay.*, l.code lease_code, t.name tenant_name, u.name unit_name FROM payments pay
      JOIN leases l ON l.id=pay.lease_id JOIN tenants t ON t.id=l.tenant_id JOIN units u ON u.id=l.unit_id
      WHERE pay.id=? AND pay.owner_id=?`, int(req.params.id), owner(req));
    if (!p) return err(res, 404, 'الإيصال غير موجود');
    const qr = await QRCode.toDataURL(`SAKAN-RECEIPT:${p.receipt_code}:${p.lease_code}:${p.amount_minor}`);
    res.json({ receipt: p, qr });
  });

  // Expenses
  app.get('/api/expenses', auth, (req: AuthedRequest, res) => {
    res.json({ expenses: all(`SELECT e.*, p.name property_name FROM expenses e JOIN properties p ON p.id=e.property_id
      WHERE e.owner_id=? ORDER BY e.expense_date DESC`, owner(req)) });
  });
  app.post('/api/expenses', auth, (req: AuthedRequest, res) => {
    const b = req.body || {};
    if (!get('SELECT id FROM properties WHERE id=? AND owner_id=?', int(b.propertyId), owner(req))) return err(res, 400, 'العقار غير موجود');
    if (int(b.amountMinor) <= 0) return err(res, 400, 'المبلغ غير صالح');
    const r = run('INSERT INTO expenses (owner_id,property_id,unit_id,category,amount_minor,expense_date,notes) VALUES (?,?,?,?,?,?,?)',
      owner(req), int(b.propertyId), int(b.unitId) || null, str(b.category, 'صيانة'), int(b.amountMinor),
      str(b.expenseDate) || today(), str(b.notes));
    res.status(201).json({ expense: get('SELECT * FROM expenses WHERE id=?', Number(r.lastInsertRowid)) });
  });
  app.delete('/api/expenses/:id', auth, (req: AuthedRequest, res) => {
    const e = get('SELECT * FROM expenses WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!e) return err(res, 404, 'المصروف غير موجود');
    run('DELETE FROM expenses WHERE id=?', e.id); res.json({ ok: true });
  });

  // Maintenance
  const maintView = (m: Row) => ({ ...m, breached: D.slaBreached(m.priority as D.Priority, String(m.created_at), String(m.status), today()) });
  app.get('/api/maintenance', auth, (req: AuthedRequest, res) => {
    const status = str(req.query.status as string);
    const rows = all(`SELECT m.*, u.name unit_name, p.name property_name FROM maintenance m
      JOIN units u ON u.id=m.unit_id JOIN properties p ON p.id=u.property_id
      WHERE m.owner_id=? ${status ? 'AND m.status=?' : ''} ORDER BY m.created_at DESC`,
      ...(status ? [owner(req), status] : [owner(req)]));
    res.json({ tickets: rows.map(maintView) });
  });
  app.post('/api/maintenance', auth, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const unit = get('SELECT * FROM units WHERE id=? AND owner_id=?', int(b.unitId), owner(req));
    if (!unit) return err(res, 400, 'الوحدة غير موجودة');
    if (!str(b.title)) return err(res, 400, 'عنوان الطلب مطلوب');
    const priority = (['urgent', 'high', 'normal', 'low'].includes(b.priority) ? b.priority : 'normal') as D.Priority;
    const r = run(`INSERT INTO maintenance (owner_id,unit_id,lease_id,title,description,priority,reported_by,assignee,cost_minor,due_date)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, owner(req), unit.id, int(b.leaseId) || null, str(b.title), str(b.description),
      priority, 'owner', str(b.assignee), Math.max(0, int(b.costMinor)), D.slaDue(priority, today()));
    audit(db, owner(req), 'maintenance.create', str(b.title));
    res.status(201).json({ ticket: maintView(get('SELECT * FROM maintenance WHERE id=?', Number(r.lastInsertRowid)) as Row) });
  });
  app.put('/api/maintenance/:id', auth, (req: AuthedRequest, res) => {
    const m = get('SELECT * FROM maintenance WHERE id=? AND owner_id=?', int(req.params.id), owner(req));
    if (!m) return err(res, 404, 'الطلب غير موجود');
    const b = req.body || {};
    const status = ['open', 'in_progress', 'done', 'cancelled'].includes(b.status) ? b.status : m.status;
    const priority = (['urgent', 'high', 'normal', 'low'].includes(b.priority) ? b.priority : m.priority) as D.Priority;
    run('UPDATE maintenance SET title=?,description=?,priority=?,status=?,assignee=?,cost_minor=?,due_date=?,resolved_at=? WHERE id=?',
      str(b.title) || m.title, str(b.description), priority, status, str(b.assignee),
      Math.max(0, int(b.costMinor, int(m.cost_minor))),
      priority !== m.priority ? D.slaDue(priority, String(m.created_at).slice(0, 10)) : m.due_date,
      status === 'done' ? new Date().toISOString() : null, m.id);
    if (status === 'done' && int(b.costMinor) > 0) {
      const unit = get('SELECT * FROM units WHERE id=?', m.unit_id) as Row;
      run('INSERT INTO expenses (owner_id,property_id,unit_id,category,amount_minor,expense_date,notes) VALUES (?,?,?,?,?,?,?)',
        owner(req), unit.property_id, unit.id, 'صيانة', int(b.costMinor), today(), `طلب صيانة: ${m.title}`);
    }
    audit(db, owner(req), 'maintenance.update', `${m.title} → ${status}`);
    res.json({ ticket: maintView(get('SELECT * FROM maintenance WHERE id=?', m.id) as Row) });
  });

  // Reports / logs
  app.get('/api/reports/rent-roll.csv', auth, (req: AuthedRequest, res) => {
    const o = owner(req);
    const rows: (string | number)[][] = [['العقار', 'الوحدة', 'المستأجر', 'رمز العقد', 'البدء', 'الانتهاء', 'الأجرة السنوية', 'المحصّل', 'الرصيد', 'المتأخرات', 'الحالة']];
    for (const l of all(`SELECT l.*, u.name unit_name, p.name property_name, t.name tenant_name FROM leases l
      JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id JOIN tenants t ON t.id=l.tenant_id
      WHERE l.owner_id=? ORDER BY p.name,u.name`, o)) {
      const v = leaseView(l, o);
      rows.push([String(l.property_name), String(l.unit_name), String(l.tenant_name), String(l.code), String(l.start_date),
        String(l.end_date), int(l.annual_rent_minor) / 100, int(v.collectedMinor) / 100, int(v.balanceMinor) / 100,
        int(v.arrearsMinor) / 100, String(l.status)]);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sakan-rent-roll.csv"');
    res.send(D.toCsv(rows));
  });
  app.get('/api/notifications', auth, (req: AuthedRequest, res) =>
    res.json({ notifications: all('SELECT * FROM notifications WHERE owner_id=? ORDER BY id DESC LIMIT 100', owner(req)) }));
  app.post('/api/reminders/arrears', auth, (req: AuthedRequest, res) => {
    const o = owner(req); let sent = 0;
    for (const l of all(`SELECT l.*, t.name tenant_name, t.phone tenant_phone FROM leases l JOIN tenants t ON t.id=l.tenant_id
      WHERE l.owner_id=? AND l.status='active'`, o)) {
      const v = leaseView(l, o);
      if (int(v.arrearsMinor) > 0) {
        notify(db, o, String(l.tenant_phone), `تذكير: متأخرات عقد ${l.code} بقيمة ${D.money(int(v.arrearsMinor))}`);
        sent++;
      }
    }
    audit(db, o, 'reminders.arrears', String(sent));
    res.json({ sent });
  });
  app.get('/api/audit', auth, (req: AuthedRequest, res) =>
    res.json({ audit: all('SELECT * FROM audit_log WHERE owner_id=? ORDER BY id DESC LIMIT 100', owner(req)) }));

  // Tenant portal (public, phone + lease code)
  const hits = new Map<string, { n: number; reset: number }>();
  function rateLimited(ip: string): boolean {
    const now = Date.now(); const h = hits.get(ip);
    if (!h || now > h.reset) { hits.set(ip, { n: 1, reset: now + 60000 }); return false; }
    return ++h.n > 30;
  }
  function portalLease(slug: string, phone: string, leaseCode: string): Row | undefined {
    const u = get('SELECT * FROM users WHERE slug=?', slug); if (!u) return undefined;
    return get(`SELECT l.*, u2.name unit_name, p.name property_name, t.name tenant_name FROM leases l
      JOIN units u2 ON u2.id=l.unit_id JOIN properties p ON p.id=u2.property_id JOIN tenants t ON t.id=l.tenant_id
      WHERE l.owner_id=? AND l.code=? AND t.phone_norm=?`, u.id, leaseCode.toUpperCase(), D.normalizePhone(phone));
  }
  app.post('/api/public/tenant/:slug', (req, res) => {
    if (rateLimited(req.ip || '')) return err(res, 429, 'محاولات كثيرة — انتظر دقيقة');
    const l = portalLease(req.params.slug, str(req.body?.phone), str(req.body?.code));
    if (!l) return err(res, 404, 'لم يتم العثور على عقد بهذه البيانات');
    const view = leaseView(l, int(l.owner_id), true);
    res.json({ lease: { code: l.code, unitName: l.unit_name, propertyName: l.property_name, tenantName: l.tenant_name,
        startDate: l.start_date, endDate: l.end_date, annualRentMinor: l.annual_rent_minor, status: l.status,
        collectedMinor: view.collectedMinor, balanceMinor: view.balanceMinor, arrearsMinor: view.arrearsMinor,
        installments: view.installments },
      maintenance: all('SELECT id,title,priority,status,due_date,created_at FROM maintenance WHERE lease_id=? ORDER BY id DESC', l.id) });
  });
  app.post('/api/public/tenant/:slug/maintenance', (req, res) => {
    if (rateLimited(req.ip || '')) return err(res, 429, 'محاولات كثيرة — انتظر دقيقة');
    const l = portalLease(req.params.slug, str(req.body?.phone), str(req.body?.code));
    if (!l) return err(res, 404, 'لم يتم العثور على عقد بهذه البيانات');
    if (!str(req.body?.title)) return err(res, 400, 'عنوان طلب الصيانة مطلوب');
    const priority = (['urgent', 'high', 'normal', 'low'].includes(req.body?.priority) ? req.body.priority : 'normal') as D.Priority;
    const r = run(`INSERT INTO maintenance (owner_id,unit_id,lease_id,title,description,priority,reported_by,due_date)
      VALUES (?,?,?,?,?,?,?,?)`, l.owner_id, l.unit_id, l.id, str(req.body.title), str(req.body.description),
      priority, 'tenant', D.slaDue(priority, today()));
    notify(db, int(l.owner_id), '', `طلب صيانة جديد من المستأجر (${l.code}): ${str(req.body.title)}`);
    audit(db, int(l.owner_id), 'maintenance.tenant', str(req.body.title));
    res.status(201).json({ ticket: get('SELECT id,title,priority,status,due_date FROM maintenance WHERE id=?', Number(r.lastInsertRowid)) });
  });

  const dist = join(process.cwd(), 'dist-client');
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get('*', (req, res, next) => { if (req.path.startsWith('/api/')) return next(); res.sendFile(join(dist, 'index.html')); });
  }
  return app;
}
