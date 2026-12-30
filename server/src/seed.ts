import type { Db } from './db.js';
import { hashPassword } from './auth.js';
import * as D from './domain.js';

// Fictional demo data only — any resemblance to real people is coincidental.
export function seedDemo(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) c FROM users').get() as { c: number };
  if (existing.c > 0) return false;
  const t = new Date().toISOString().slice(0, 10);
  const run = (sql: string, ...p: unknown[]) => Number(db.prepare(sql).run(...(p as never[])).lastInsertRowid);
  const owner = run(`INSERT INTO users (name,email,password_hash,slug,city,currency,late_fee_type,late_fee_value,late_fee_cap,grace_days)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, 'إدارة سكن التجريبية', 'demo@sakan.app', hashPassword('demo1234'), 'sakan', 'رام الله', 'ILS', 'percent', 2, 20000, 5);
  const props = [
    run('INSERT INTO properties (owner_id,name,city,area,address) VALUES (?,?,?,?,?)', owner, 'عمارة الياسمين', 'رام الله', 'الماصيون', 'شارع الياسمين 12'),
    run('INSERT INTO properties (owner_id,name,city,area,address) VALUES (?,?,?,?,?)', owner, 'برج النخيل', 'البيرة', 'وسط البلد', 'شارع النخيل 3'),
    run('INSERT INTO properties (owner_id,name,city,area,address) VALUES (?,?,?,?,?)', owner, 'بيت الزيتون', 'الخليل', 'عين سارة', 'حي الزيتون'),
  ];
  const unitDefs: [number, string, number, number, number, number, number, string][] = [
    [0, 'شقة 101', 1, 3, 1, 95, 2400000, 'occupied'], [0, 'شقة 102', 1, 2, 1, 75, 1800000, 'occupied'],
    [0, 'شقة 201', 2, 4, 2, 130, 3200000, 'occupied'], [0, 'شقة 202', 2, 3, 1, 100, 2500000, 'vacant'],
    [1, 'شقة 5A', 5, 3, 2, 115, 3600000, 'occupied'], [1, 'شقة 5B', 5, 2, 1, 80, 2600000, 'occupied'],
    [1, 'محل تجاري', 0, 1, 1, 60, 4800000, 'occupied'], [1, 'شقة 6A', 6, 3, 2, 120, 3800000, 'maintenance'],
    [2, 'طابق أرضي', 0, 4, 2, 150, 2000000, 'occupied'], [2, 'طابق أول', 1, 3, 1, 110, 1700000, 'vacant'],
  ];
  const units = unitDefs.map(([p, name, floor, rooms, baths, area, rent, status]) =>
    run('INSERT INTO units (owner_id,property_id,name,floor,rooms,baths,area_sqm,asking_rent_minor,status) VALUES (?,?,?,?,?,?,?,?,?)',
      owner, props[p], name, floor, rooms, baths, area, rent, status));
  const tenantDefs: [string, string][] = [
    ['أحمد الخالدي', '0599100001'], ['سارة منصور', '0599100002'], ['محمد العتيبي', '0599100003'],
    ['ليان حداد', '0599100004'], ['خالد النجار', '0599100005'], ['ريم الشريف', '0599100006'],
    ['يوسف حمدان', '0599100007'], ['هبة القاضي', '0599100008'],
  ];
  const tenants = tenantDefs.map(([name, phone]) =>
    run('INSERT INTO tenants (owner_id,name,phone,phone_norm,id_last4,notes) VALUES (?,?,?,?,?,?)',
      owner, name, phone, D.normalizePhone(phone), phone.slice(-4), 'بيانات تجريبية خيالية'));
  // leases: [unitIdx, tenantIdx, startOffsetMonths, annual, frequency, count, paidInstallments, escalation]
  const leaseDefs: [number, number, number, number, D.Frequency, number, number, number][] = [
    [0, 0, -6, 2400000, 'quarterly', 4, 2, 3],      // healthy
    [1, 1, -11, 1800000, 'monthly', 12, 11, 5],      // expiring soon
    [2, 2, -8, 3200000, 'semiannual', 2, 1, 0],
    [4, 3, -4, 3600000, 'quarterly', 4, 1, 4],       // one overdue (arrears)
    [5, 4, -3, 2600000, 'monthly', 12, 3, 0],
    [6, 5, -9, 4800000, 'annual', 1, 1, 7],          // shop, paid by cheque
    [8, 6, -5, 2000000, 'quarterly', 4, 2, 0],
    [3, 7, -14, 2500000, 'monthly', 12, 12, 0],      // expired/ended -> unit vacant again
  ];
  const leaseIds: number[] = [];
  leaseDefs.forEach(([u, tn, offset, annual, freq, count, paidCount, esc], idx) => {
    const start = D.addMonthsClamp(t, offset);
    const end = D.leaseEndDate(start, 12);
    const status = idx === 7 ? 'terminated' : 'active';
    const id = run(`INSERT INTO leases (owner_id,code,unit_id,tenant_id,start_date,end_date,annual_rent_minor,deposit_minor,
      frequency,installments_count,escalation_pct,status,documents_json,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      owner, `SK-DEMO0${idx + 1}`, units[u], tenants[tn], start, end, annual, Math.round(annual / 12),
      freq, count, esc, status, JSON.stringify({ idCopy: true, contract: true, keys: idx !== 3, cheques: freq !== 'monthly', depositReceipt: true }),
      'عقد تجريبي خيالي');
    leaseIds.push(id);
    const schedule = D.leaseSchedule(start, annual, freq, count);
    schedule.forEach((s) => run('INSERT INTO installments (owner_id,lease_id,seq,due_date,amount_minor) VALUES (?,?,?,?,?)',
      owner, id, s.seq, s.dueDate, s.amountMinor));
    for (let i = 0; i < paidCount && i < schedule.length; i++) {
      const s = schedule[i];
      const isCheque = freq !== 'monthly';
      run(`INSERT INTO payments (owner_id,lease_id,amount_minor,paid_date,method,cheque_number,bank,cheque_date,cheque_status,receipt_code,notes)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, owner, id, s.amountMinor, s.dueDate, isCheque ? 'cheque' : 'transfer',
        isCheque ? `10${idx}${i}` : '', isCheque ? 'بنك فلسطين' : '', isCheque ? s.dueDate : '',
        isCheque ? 'cleared' : null, `RC-DEMO${idx}${i}`, 'دفعة تجريبية');
    }
  });
  // A bounced cheque on the arrears lease (does not count as collected)
  run(`INSERT INTO payments (owner_id,lease_id,amount_minor,paid_date,method,cheque_number,bank,cheque_date,cheque_status,receipt_code,notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, owner, leaseIds[3], 900000, D.addDays(t, -20), 'cheque', '2099', 'بنك فلسطين',
    D.addDays(t, -20), 'bounced', 'RC-DEMOB1', 'شيك مرتجع تجريبي');
  // Maintenance
  const maint: [number, number | null, string, D.Priority, string, string, number][] = [
    [7, null, 'تسريب في الحمام الرئيسي', 'urgent', 'in_progress', 'owner', 45000],
    [0, leaseIds[0], 'ضعف ضغط المياه', 'normal', 'open', 'tenant', 0],
    [4, leaseIds[3], 'عطل في التكييف', 'high', 'open', 'tenant', 0],
    [6, leaseIds[5], 'إصلاح باب المحل', 'low', 'done', 'owner', 30000],
  ];
  maint.forEach(([u, l, title, priority, status, by, cost]) =>
    run(`INSERT INTO maintenance (owner_id,unit_id,lease_id,title,description,priority,status,reported_by,cost_minor,due_date)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, owner, units[u], l, title, 'طلب تجريبي', priority, status, by, cost, D.slaDue(priority, t)));
  // Expenses
  run('INSERT INTO expenses (owner_id,property_id,category,amount_minor,expense_date,notes) VALUES (?,?,?,?,?,?)',
    owner, props[0], 'صيانة مصعد', 120000, D.addDays(t, -40), 'تجريبي');
  run('INSERT INTO expenses (owner_id,property_id,category,amount_minor,expense_date,notes) VALUES (?,?,?,?,?,?)',
    owner, props[1], 'تنظيف وحراسة', 80000, D.addDays(t, -15), 'تجريبي');
  run('INSERT INTO notifications (owner_id,recipient,message) VALUES (?,?,?)', owner, '', 'تم إنشاء بيانات سكن التجريبية الخيالية');
  run('INSERT INTO audit_log (owner_id,action,detail) VALUES (?,?,?)', owner, 'seed.demo', 'fictional data');
  return true;
}
