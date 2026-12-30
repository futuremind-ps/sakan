// Sakan pure domain engine — no I/O, fully unit-tested. Money = integer minor units.
export type Frequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual';
export const FREQ_MONTHS: Record<Frequency, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
export const FREQ_DEFAULT_COUNT: Record<Frequency, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };

const DAY = 86400000;
export function parseDate(iso: string): Date { const d = new Date(iso + 'T00:00:00Z'); if (isNaN(d.getTime())) throw new Error('تاريخ غير صالح'); return d; }
export function toISO(d: Date): string { return d.toISOString().slice(0, 10); }
export function addDays(iso: string, days: number): string { return toISO(new Date(parseDate(iso).getTime() + days * DAY)); }
export function diffDays(a: string, b: string): number { return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / DAY); }
export function addMonthsClamp(iso: string, months: number): string {
  const d = parseDate(iso); const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last)); return toISO(target);
}
export function leaseEndDate(start: string, months = 12): string { return addDays(addMonthsClamp(start, months), -1); }

export function splitAmount(totalMinor: number, count: number): number[] {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) throw new Error('المبلغ غير صالح');
  if (!Number.isInteger(count) || count < 1 || count > 60) throw new Error('عدد الدفعات غير صالح');
  const base = Math.floor(totalMinor / count); const rem = totalMinor - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < rem ? 1 : 0));
}

export interface ScheduleItem { seq: number; dueDate: string; amountMinor: number }
export function leaseSchedule(start: string, annualRentMinor: number, frequency: Frequency, count?: number): ScheduleItem[] {
  parseDate(start);
  if (annualRentMinor <= 0) throw new Error('الأجرة السنوية يجب أن تكون أكبر من صفر');
  const n = count ?? FREQ_DEFAULT_COUNT[frequency];
  const amounts = splitAmount(annualRentMinor, n);
  const step = FREQ_MONTHS[frequency];
  // Custom counts (e.g. 3 cheques a year) spread evenly across 12 months.
  return amounts.map((amountMinor, i) => ({
    seq: i + 1, amountMinor,
    dueDate: count === undefined || n === FREQ_DEFAULT_COUNT[frequency]
      ? addMonthsClamp(start, i * step)
      : addMonthsClamp(start, Math.round((i * 12) / n)),
  }));
}

/** Daily proration of a monthly rent for a partial month (inclusive days). */
export function prorateMonthly(monthlyMinor: number, fromISO: string, toISODate: string): { days: number; daysInMonth: number; amountMinor: number } {
  const from = parseDate(fromISO); const to = parseDate(toISODate);
  if (to < from) throw new Error('تاريخ النهاية قبل البداية');
  const days = diffDays(fromISO, toISODate) + 1;
  const daysInMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0)).getUTCDate();
  return { days, daysInMonth, amountMinor: Math.round((monthlyMinor * days) / daysInMonth) };
}
/** Prorated rent between two dates from an annual rent (actual/365). */
export function prorateAnnual(annualMinor: number, fromISO: string, toISODate: string): number {
  const days = diffDays(fromISO, toISODate) + 1;
  if (days <= 0) throw new Error('فترة غير صالحة');
  return Math.round((annualMinor * days) / 365);
}

export type InstallmentStatus = 'paid' | 'partial' | 'overdue' | 'due' | 'upcoming';
export function installmentStatus(amountMinor: number, paidMinor: number, dueDate: string, today: string, graceDays = 0): InstallmentStatus {
  if (paidMinor >= amountMinor) return 'paid';
  const lateBy = diffDays(dueDate, today);
  if (lateBy > graceDays) return 'overdue';
  if (paidMinor > 0) return 'partial';
  return lateBy >= 0 ? 'due' : 'upcoming';
}

export interface LateFeeConfig { type: 'none' | 'flat' | 'percent'; value: number; capMinor: number; graceDays: number }
export function lateFee(outstandingMinor: number, dueDate: string, today: string, cfg: LateFeeConfig): number {
  if (cfg.type === 'none' || outstandingMinor <= 0) return 0;
  if (diffDays(dueDate, today) <= cfg.graceDays) return 0;
  const raw = cfg.type === 'flat' ? cfg.value : Math.round((outstandingMinor * cfg.value) / 100);
  return cfg.capMinor > 0 ? Math.min(raw, cfg.capMinor) : raw;
}

export interface Aging { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number; total: number }
export function arrearsAging(items: { dueDate: string; outstandingMinor: number }[], today: string): Aging {
  const a: Aging = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
  for (const it of items) {
    if (it.outstandingMinor <= 0) continue;
    const late = diffDays(it.dueDate, today); a.total += it.outstandingMinor;
    if (late <= 0) a.current += it.outstandingMinor;
    else if (late <= 30) a.d1_30 += it.outstandingMinor;
    else if (late <= 60) a.d31_60 += it.outstandingMinor;
    else if (late <= 90) a.d61_90 += it.outstandingMinor;
    else a.d90plus += it.outstandingMinor;
  }
  return a;
}

export const pct = (num: number, den: number): number => (den <= 0 ? 0 : Math.round((num / den) * 1000) / 10);
export function collectionRate(dueMinor: number, collectedMinor: number): number { return pct(Math.min(collectedMinor, dueMinor), dueMinor); }
export function occupancyRate(occupied: number, total: number): number { return pct(occupied, total); }
export function propertyYield(collectedMinor: number, expensesMinor: number): { netMinor: number; marginPct: number } {
  const netMinor = collectedMinor - expensesMinor;
  return { netMinor, marginPct: pct(netMinor, collectedMinor) };
}

export type ExpiryWindow = 'expired' | 'd30' | 'd60' | 'd90' | 'later';
export function expiryWindow(endDate: string, today: string): { window: ExpiryWindow; daysLeft: number } {
  const daysLeft = diffDays(today, endDate);
  const window: ExpiryWindow = daysLeft < 0 ? 'expired' : daysLeft <= 30 ? 'd30' : daysLeft <= 60 ? 'd60' : daysLeft <= 90 ? 'd90' : 'later';
  return { window, daysLeft };
}
export function renewalOffer(annualRentMinor: number, escalationPct: number): { newAnnualMinor: number; increaseMinor: number; monthlyMinor: number } {
  if (escalationPct < 0 || escalationPct > 100) throw new Error('نسبة الزيادة غير صالحة');
  const newAnnualMinor = Math.round(annualRentMinor * (1 + escalationPct / 100));
  return { newAnnualMinor, increaseMinor: newAnnualMinor - annualRentMinor, monthlyMinor: Math.round(newAnnualMinor / 12) };
}
export function depositSettlement(depositMinor: number, deductions: { label: string; amountMinor: number }[], unpaidMinor = 0) {
  const deductionsTotal = deductions.reduce((s, d) => s + d.amountMinor, 0);
  const refundMinor = depositMinor - deductionsTotal - unpaidMinor;
  return { depositMinor, deductionsTotal, unpaidMinor, refundMinor, owedByTenantMinor: refundMinor < 0 ? -refundMinor : 0 };
}

export type Priority = 'urgent' | 'high' | 'normal' | 'low';
export const SLA_DAYS: Record<Priority, number> = { urgent: 1, high: 3, normal: 7, low: 14 };
export function slaDue(priority: Priority, createdISO: string): string { return addDays(createdISO.slice(0, 10), SLA_DAYS[priority]); }
export function slaBreached(priority: Priority, createdISO: string, status: string, today: string): boolean {
  return status !== 'done' && status !== 'cancelled' && diffDays(slaDue(priority, createdISO), today) > 0;
}

export type ChequeStatus = 'pending' | 'deposited' | 'cleared' | 'bounced' | 'replaced';
const CHEQUE_FLOW: Record<ChequeStatus, ChequeStatus[]> = {
  pending: ['deposited', 'replaced'], deposited: ['cleared', 'bounced'], cleared: [], bounced: ['replaced', 'deposited'], replaced: [],
};
export function chequeTransition(from: ChequeStatus, to: ChequeStatus): boolean { return CHEQUE_FLOW[from]?.includes(to) ?? false; }
/** A bounced/replaced cheque does not count as collected rent. */
export function chequeCountsAsPaid(status: ChequeStatus | null): boolean { return status === null || status === 'pending' || status === 'deposited' || status === 'cleared'; }

export function normalizeArabic(s: string): string {
  return s.replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim().toLowerCase();
}
export function normalizePhone(s: string): string {
  let p = normalizeArabic(s).replace(/[^\d+]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (/^05\d{8}$/.test(p)) p = '+970' + p.slice(1);
  return p;
}
export function slugify(s: string): string {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return base || 'sakan';
}
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}
export function csvEscape(v: string | number): string {
  const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCsv(rows: (string | number)[][]): string {
  return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}
export function money(minor: number, currency = 'ILS'): string {
  const sym: Record<string, string> = { ILS: '₪', JOD: 'د.أ', USD: '$', EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ' };
  return `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${sym[currency] || currency}`;
}
