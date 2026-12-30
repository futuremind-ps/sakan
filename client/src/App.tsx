import { useCallback, useEffect, useState } from 'react';
import { api, post, put, patch, del, downloadCsv, fmtMoney, toMinor, getToken, setToken } from './api';

type Any = Record<string, any>;
const FREQ: Record<string, string> = { monthly: 'شهري', quarterly: 'ربع سنوي', semiannual: 'نصف سنوي', annual: 'سنوي' };
const STATUS: Record<string, string> = { vacant: 'شاغرة', occupied: 'مؤجرة', maintenance: 'صيانة', active: 'نشط', terminated: 'منتهٍ', renewed: 'مجدّد', expired: 'منتهي المدة' };
const ISTATUS: Record<string, string> = { paid: 'مدفوعة', partial: 'جزئية', overdue: 'متأخرة', due: 'مستحقة', upcoming: 'قادمة' };
const CHEQUE: Record<string, string> = { pending: 'بانتظار الإيداع', deposited: 'مودع', cleared: 'مُحصّل', bounced: 'مرتجع', replaced: 'مستبدل' };
const PRIORITY: Record<string, string> = { urgent: 'عاجل', high: 'عالية', normal: 'عادية', low: 'منخفضة' };
const MSTATUS: Record<string, string> = { open: 'مفتوح', in_progress: 'قيد التنفيذ', done: 'منجز', cancelled: 'ملغي' };
const today = () => new Date().toISOString().slice(0, 10);

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/');
  useEffect(() => { const f = () => setHash(location.hash.slice(1) || '/'); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return hash;
}
const go = (p: string) => { location.hash = p; };

export default function App() {
  const route = useHash();
  const [user, setUser] = useState<Any | null>(null);
  const [toast, setToast] = useState('');
  const notify = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 3500); }, []);
  useEffect(() => { if (getToken()) api('/me').then((d: Any) => setUser(d.user)).catch(() => setToken('')); }, []);
  const currency = user?.currency || 'ILS';
  const money = (m: number) => fmtMoney(m || 0, currency);

  if (route.startsWith('/tenant/')) return <><TenantPortal slug={route.split('/')[2] || 'sakan'} notify={notify} />{toast && <div className="toast">{toast}</div>}</>;
  if (!user) {
    if (route === '/login' || route === '/register') return <><Auth register={route === '/register'} onAuth={(u) => { setUser(u); go('/dashboard'); }} />{toast && <div className="toast">{toast}</div>}</>;
    return <Landing />;
  }
  const page = route.split('/')[1] || 'dashboard';
  const nav: [string, string][] = [['dashboard', 'لوحة القيادة'], ['properties', 'العقارات'], ['units', 'الوحدات'], ['tenants', 'المستأجرون'], ['leases', 'العقود'], ['maintenance', 'الصيانة'], ['reports', 'التقارير'], ['settings', 'الإعدادات']];
  return (
    <div className="shell">
      <aside className="side no-print">
        <div className="brand">🏠 سكن <span>Sakan</span></div>
        <div className="side-user">{user.name}<small>بوابة المستأجر: #/tenant/{user.slug}</small></div>
        <nav>{nav.map(([k, label]) => <a key={k} href={'#/' + k} className={page === k || (k === 'leases' && page === 'lease') ? 'active' : ''}>{label}</a>)}</nav>
        <button className="ghost" onClick={() => { setToken(''); setUser(null); go('/'); }}>تسجيل الخروج</button>
      </aside>
      <main className="main">
        {page === 'dashboard' && <Dashboard money={money} notify={notify} />}
        {page === 'properties' && <Properties money={money} notify={notify} />}
        {page === 'units' && <Units money={money} notify={notify} />}
        {page === 'tenants' && <Tenants notify={notify} />}
        {page === 'leases' && <Leases money={money} notify={notify} />}
        {page === 'lease' && <LeaseDetail id={route.split('/')[2]} money={money} notify={notify} />}
        {page === 'maintenance' && <Maintenance money={money} notify={notify} />}
        {page === 'reports' && <Reports money={money} notify={notify} />}
        {page === 'settings' && <Settings user={user} setUser={setUser} notify={notify} />}
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function Landing() {
  return <div className="landing">
    <header><div className="brand">🏠 سكن <span>Sakan</span></div>
      <div><a className="btn ghost" href="#/login">دخول</a> <a className="btn" href="#/register">ابدأ مجانًا</a></div></header>
    <section className="hero">
      <h1>عقود وأجرة وصيانة…<br />بدون الفوضى.</h1>
      <p>سكن نظام عربي أولًا للمالكين الصغار والمكاتب: وحدات ومستأجرون وعقود بأقساط وشيكات،
        متأخرات واضحة، تنبيهات انتهاء وتجديد، طلبات صيانة، وبوابة يرى فيها المستأجر جدوله ورصيده فقط.</p>
      <div className="cta"><a className="btn big" href="#/register">أنشئ حسابك</a><a className="btn big ghost" href="#/tenant/sakan">بوابة المستأجر التجريبية</a></div>
      <small>حساب تجريبي: demo@sakan.app / demo1234 — بيانات خيالية بالكامل.</small>
    </section>
    <section className="features">
      {[['📄', 'عقود وأقساط', 'شهري أو ربع سنوي أو شيكات سنوية، مع تقسيم دقيق وتواريخ مضبوطة لنهاية الشهر.'],
        ['🧾', 'شيكات موثقة', 'من الانتظار إلى الإيداع والتحصيل أو الارتجاع والاستبدال، وإيصالات QR.'],
        ['⏰', 'انتهاء وتجديد', 'تنبيهات قبل 90/60/30 يومًا وعرض تجديد بنسبة زيادة محسوبة.'],
        ['🔧', 'صيانة بأولويات', 'طلبات من المستأجر أو المالك مع مهل SLA وتتبع كلفة.'],
        ['📊', 'عائد واضح', 'إشغال وتحصيل ومتأخرات وعائد كل عقار بعد المصاريف.'],
        ['🔐', 'خصوصية', 'كل مالك يرى بياناته فقط، والمستأجر يرى عقده فقط.']].map(([i, t, d]) =>
        <div className="card" key={t}><div className="fic">{i}</div><h3>{t}</h3><p>{d}</p></div>)}
    </section>
    <footer>سكن أداة إدارة وتوثيق، وليس استشارة قانونية — صيغ العقود والقوانين تختلف بين البلدان. · FutureMind Technologies · MIT</footer>
  </div>;
}

function Auth({ register, onAuth }: { register: boolean; onAuth: (u: Any) => void }) {
  const [f, setF] = useState({ name: '', email: '', password: '', city: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const d: Any = await post('/auth/' + (register ? 'register' : 'login'), f); setToken(d.token); onAuth(d.user); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return <div className="auth"><form className="card form" onSubmit={submit}>
    <div className="brand">🏠 سكن</div><h2>{register ? 'حساب مالك جديد' : 'تسجيل الدخول'}</h2>
    {register && <label>الاسم<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
    <label>البريد الإلكتروني<input required type="email" dir="ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
    <label>كلمة المرور<input required type="password" dir="ltr" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
    {register && <label>المدينة<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>}
    {error && <div className="error">{error}</div>}
    <button className="btn big" disabled={busy}>{busy ? '…' : register ? 'إنشاء الحساب' : 'دخول'}</button>
    {!register && <small>تجريبي: demo@sakan.app / demo1234</small>}
    <a href={register ? '#/login' : '#/register'}>{register ? 'عندي حساب' : 'حساب جديد'}</a>
  </form></div>;
}

function useLoad<T>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState('');
  const reload = useCallback(() => { api(path).then((d) => setData(d as T)).catch((e) => setError(e.message)); }, [path]);
  useEffect(reload, [reload, ...deps]);
  return { data, error, reload };
}
const Loading = () => <div className="empty">جارٍ التحميل…</div>;
const Empty = ({ text }: { text: string }) => <div className="empty">{text}</div>;
function Badge({ v, map }: { v: string; map: Record<string, string> }) {
  const tone = ['paid', 'occupied', 'active', 'cleared', 'done'].includes(v) ? 'ok'
    : ['overdue', 'bounced', 'urgent', 'expired'].includes(v) ? 'bad'
    : ['partial', 'due', 'pending', 'deposited', 'open', 'high', 'maintenance'].includes(v) ? 'warn' : '';
  return <span className={'badge ' + tone}>{map[v] || v}</span>;
}

function Dashboard({ money, notify }: { money: (n: number) => string; notify: (m: string) => void }) {
  const { data, error, reload } = useLoad<Any>('/dashboard');
  if (error) return <Empty text={error} />; if (!data) return <Loading />;
  const kpis: [string, string][] = [
    ['العقارات', data.properties], ['الوحدات', data.units], ['نسبة الإشغال', data.occupancyRate + '%'],
    ['شاغرة', data.vacant], ['عقود نشطة', data.activeLeases],
    ['مستحق هذا الشهر', money(data.dueThisMonthMinor)], ['محصّل هذا الشهر', money(data.collectedThisMonthMinor)],
    ['المتأخرات', money(data.arrearsMinor)], ['صافي العائد', money(data.yield.netMinor)],
  ];
  return <><div className="head"><h1>لوحة القيادة</h1>
    <button className="btn" onClick={async () => { const d: Any = await post('/reminders/arrears', {}); notify(`سُجّل ${d.sent} تذكير متأخرات`); reload(); }}>تذكير المتأخرين</button></div>
    <div className="kpis">{kpis.map(([k, v]) => <div className="card kpi" key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
    <div className="grid2">
      <section className="card"><h3>⏰ عقود تقترب من الانتهاء</h3>
        {data.expiring.length === 0 ? <Empty text="لا عقود تنتهي خلال 90 يومًا" /> :
          data.expiring.map((l: Any) => <div className="row" key={l.id}><a href={'#/lease/' + l.id}>{l.code}</a>
            <span>{l.property_name} · {l.unit_name} · {l.tenant_name}</span>
            <b className={l.daysLeft <= 30 ? 'bad-text' : ''}>{l.daysLeft < 0 ? 'منتهٍ' : `بقي ${l.daysLeft} يوم`}</b></div>)}
      </section>
      <section className="card"><h3>🔴 متأخرات وشيكات مرتجعة</h3>
        {data.arrearsLeases.map((l: Any) => <div className="row" key={l.id}><a href={'#/lease/' + l.id}>{l.code}</a>
          <span>{l.tenant_name}</span><b className="bad-text">{money(l.arrearsMinor)}</b></div>)}
        {data.bouncedCheques.map((p: Any) => <div className="row" key={p.id}><span>شيك {p.cheque_number} ({p.lease_code})</span><Badge v="bounced" map={CHEQUE} /><b>{money(p.amount_minor)}</b></div>)}
        {data.arrearsLeases.length === 0 && data.bouncedCheques.length === 0 && <Empty text="لا متأخرات — ممتاز" />}
      </section>
      <section className="card"><h3>🔧 صيانة مفتوحة</h3>
        {data.openMaintenance.length === 0 ? <Empty text="لا طلبات مفتوحة" /> :
          data.openMaintenance.map((m: Any) => <div className="row" key={m.id}><span>{m.title} — {m.unit_name}</span>
            <Badge v={m.priority} map={PRIORITY} />{m.breached && <span className="badge bad">تجاوز المهلة</span>}</div>)}
      </section>
      <section className="card"><h3>📊 العائد</h3>
        <div className="row"><span>المصاريف المسجلة</span><b>{money(data.expensesMinor)}</b></div>
        <div className="row"><span>صافي بعد المصاريف</span><b>{money(data.yield.netMinor)}</b></div>
        <div className="row"><span>هامش الصافي</span><b>{data.yield.marginPct}%</b></div>
      </section>
    </div></>;
}

function Properties({ money, notify }: Any) {
  const { data, reload } = useLoad<Any>('/properties');
  const [f, setF] = useState({ name: '', city: '', area: '', address: '' });
  if (!data) return <Loading />;
  return <><div className="head"><h1>العقارات</h1></div>
    <form className="card form inline" onSubmit={async (e) => { e.preventDefault(); await post('/properties', f); setF({ name: '', city: '', area: '', address: '' }); notify('أُضيف العقار'); reload(); }}>
      <input required placeholder="اسم العقار/المبنى" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input placeholder="المدينة" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
      <input placeholder="الحي" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} />
      <input placeholder="العنوان" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
      <button className="btn">إضافة عقار</button></form>
    <div className="grid2">{data.properties.map((p: Any) => <section className="card" key={p.id}>
      <h3>{p.name} <small>{p.city} · {p.area}</small></h3>
      <div className="row"><span>الوحدات</span><b>{p.units.length}</b></div>
      <div className="row"><span>الإشغال</span><b>{p.occupancyRate}%</b></div>
      <div className="row"><span>المحصّل</span><b>{money(p.collectedMinor)}</b></div>
      <div className="row"><span>المصاريف</span><b>{money(p.expensesMinor)}</b></div>
      <div className="row"><span>الصافي</span><b>{money(p.yield.netMinor)}</b></div>
      {p.units.map((u: Any) => <div className="row sub" key={u.id}><span>{u.name} — {u.rooms} غرف</span><Badge v={u.status} map={STATUS} /></div>)}
    </section>)}</div></>;
}

function Units({ money, notify }: Any) {
  const { data, reload } = useLoad<Any>('/units');
  const props = useLoad<Any>('/properties');
  const [f, setF] = useState({ propertyId: '', name: '', floor: '0', rooms: '3', baths: '1', areaSqm: '', rent: '', status: 'vacant' });
  if (!data || !props.data) return <Loading />;
  return <><div className="head"><h1>الوحدات</h1></div>
    <form className="card form inline" onSubmit={async (e) => { e.preventDefault();
      await post('/units', { ...f, propertyId: Number(f.propertyId || props.data!.properties[0]?.id), floor: Number(f.floor), rooms: Number(f.rooms), baths: Number(f.baths), areaSqm: Number(f.areaSqm), askingRentMinor: toMinor(f.rent) });
      notify('أُضيفت الوحدة'); reload(); props.reload(); }}>
      <select value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
        {props.data.properties.map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <input required placeholder="اسم الوحدة (شقة 101)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input type="number" placeholder="الطابق" value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })} />
      <input type="number" step="0.5" placeholder="غرف" value={f.rooms} onChange={(e) => setF({ ...f, rooms: e.target.value })} />
      <input type="number" placeholder="حمامات" value={f.baths} onChange={(e) => setF({ ...f, baths: e.target.value })} />
      <input type="number" placeholder="المساحة م²" value={f.areaSqm} onChange={(e) => setF({ ...f, areaSqm: e.target.value })} />
      <input type="number" placeholder="الأجرة السنوية المطلوبة" value={f.rent} onChange={(e) => setF({ ...f, rent: e.target.value })} />
      <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
        <option value="vacant">شاغرة</option><option value="maintenance">صيانة</option></select>
      <button className="btn">إضافة وحدة</button></form>
    <div className="card table-wrap"><table><thead><tr><th>الوحدة</th><th>العقار</th><th>طابق</th><th>غرف/حمام</th><th>مساحة</th><th>الأجرة المطلوبة</th><th>الحالة</th><th></th></tr></thead>
      <tbody>{data.units.map((u: Any) => <tr key={u.id}><td>{u.name}</td><td>{u.property_name}</td><td>{u.floor}</td>
        <td>{u.rooms}/{u.baths}</td><td>{u.area_sqm} م²</td><td>{money(u.asking_rent_minor)}</td><td><Badge v={u.status} map={STATUS} /></td>
        <td>{u.status !== 'occupied' && <button className="ghost small" onClick={async () => {
          await put('/units/' + u.id, { status: u.status === 'vacant' ? 'maintenance' : 'vacant' }); reload(); }}>
          {u.status === 'vacant' ? 'للصيانة' : 'إتاحتها'}</button>}</td></tr>)}</tbody></table></div></>;
}

function Tenants({ notify }: Any) {
  const [q, setQ] = useState('');
  const { data, reload } = useLoad<Any>('/tenants?q=' + encodeURIComponent(q), [q]);
  const [f, setF] = useState({ name: '', phone: '', email: '', idLast4: '' });
  return <><div className="head"><h1>المستأجرون</h1>
    <input className="search" placeholder="بحث بالاسم أو الهاتف…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <form className="card form inline" onSubmit={async (e) => { e.preventDefault(); await post('/tenants', f); setF({ name: '', phone: '', email: '', idLast4: '' }); notify('أُضيف المستأجر'); reload(); }}>
      <input required placeholder="الاسم الكامل" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input placeholder="الهاتف" dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      <input placeholder="البريد" dir="ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <input placeholder="آخر 4 من الهوية" maxLength={4} value={f.idLast4} onChange={(e) => setF({ ...f, idLast4: e.target.value })} />
      <button className="btn">إضافة مستأجر</button></form>
    {!data ? <Loading /> : <div className="card table-wrap"><table><thead><tr><th>الاسم</th><th>الهاتف</th><th>الهوية</th><th>العقود</th></tr></thead>
      <tbody>{data.tenants.map((t: Any) => <tr key={t.id}><td>{t.name}</td><td dir="ltr">{t.phone}</td>
        <td>{t.id_last4 ? '••••' + t.id_last4 : '—'}</td>
        <td>{t.leases.map((l: Any) => <a key={l.id} href={'#/lease/' + l.id} className="chip">{l.code}</a>)}</td></tr>)}</tbody></table>
      {data.tenants.length === 0 && <Empty text="لا مستأجرين بعد" />}</div>}</>;
}

function Leases({ money, notify }: Any) {
  const { data, reload } = useLoad<Any>('/leases');
  const units = useLoad<Any>('/units'); const tenants = useLoad<Any>('/tenants');
  const [f, setF] = useState({ unitId: '', tenantId: '', startDate: today(), annual: '', deposit: '', frequency: 'quarterly', count: '4', escalationPct: '0' });
  if (!data || !units.data || !tenants.data) return <Loading />;
  const vacant = units.data.units.filter((u: Any) => u.status === 'vacant');
  return <><div className="head"><h1>العقود</h1></div>
    <form className="card form inline" onSubmit={async (e) => { e.preventDefault();
      try { const d: Any = await post('/leases', { unitId: Number(f.unitId || vacant[0]?.id), tenantId: Number(f.tenantId || tenants.data!.tenants[0]?.id),
        startDate: f.startDate, annualRentMinor: toMinor(f.annual), depositMinor: toMinor(f.deposit),
        frequency: f.frequency, installmentsCount: Number(f.count), escalationPct: Number(f.escalationPct) });
        notify('أُنشئ العقد ' + d.lease.code); reload(); units.reload(); go('/lease/' + d.lease.id);
      } catch (err) { notify((err as Error).message); } }}>
      <select value={f.unitId} onChange={(e) => setF({ ...f, unitId: e.target.value })}>
        {vacant.map((u: Any) => <option key={u.id} value={u.id}>{u.property_name} — {u.name}</option>)}</select>
      <select value={f.tenantId} onChange={(e) => setF({ ...f, tenantId: e.target.value })}>
        {tenants.data.tenants.map((t: Any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      <input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
      <input required type="number" placeholder="الأجرة السنوية" value={f.annual} onChange={(e) => setF({ ...f, annual: e.target.value })} />
      <input type="number" placeholder="التأمين" value={f.deposit} onChange={(e) => setF({ ...f, deposit: e.target.value })} />
      <select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value, count: { monthly: '12', quarterly: '4', semiannual: '2', annual: '1' }[e.target.value] || '4' })}>
        {Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <input type="number" min="1" max="60" title="عدد الدفعات/الشيكات" value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} />
      <input type="number" step="0.5" title="زيادة التجديد %" placeholder="زيادة %" value={f.escalationPct} onChange={(e) => setF({ ...f, escalationPct: e.target.value })} />
      <button className="btn">إنشاء عقد</button></form>
    <div className="card table-wrap"><table><thead><tr><th>الرمز</th><th>الوحدة</th><th>المستأجر</th><th>الفترة</th><th>الأجرة</th><th>المحصّل</th><th>الرصيد</th><th>متأخرات</th><th>الحالة</th></tr></thead>
      <tbody>{data.leases.map((l: Any) => <tr key={l.id}><td><a href={'#/lease/' + l.id}>{l.code}</a></td>
        <td>{l.property_name} · {l.unit_name}</td><td>{l.tenant_name}</td><td dir="ltr">{l.start_date} ← {l.end_date}</td>
        <td>{money(l.annual_rent_minor)}</td><td>{money(l.collectedMinor)}</td><td>{money(l.balanceMinor)}</td>
        <td className={l.arrearsMinor > 0 ? 'bad-text' : ''}>{money(l.arrearsMinor)}</td><td><Badge v={l.status} map={STATUS} /></td></tr>)}</tbody></table>
      {data.leases.length === 0 && <Empty text="لا عقود بعد" />}</div></>;
}

function LeaseDetail({ id, money, notify }: Any) {
  const { data, error, reload } = useLoad<Any>('/leases/' + id);
  const [pay, setPay] = useState({ amount: '', method: 'transfer', paidDate: today(), chequeNumber: '', bank: '', chequeDate: '' });
  const [receipt, setReceipt] = useState<Any | null>(null);
  const [deduct, setDeduct] = useState({ label: 'أضرار/تنظيف', amount: '' });
  if (error) return <Empty text={error} />; if (!data) return <Loading />;
  const l = data.lease; const docs = l.documents || {};
  const docLabels: [string, string][] = [['idCopy', 'صورة هوية'], ['contract', 'العقد موقّع'], ['keys', 'المفاتيح مسلّمة'], ['cheques', 'الشيكات مستلمة'], ['depositReceipt', 'إيصال التأمين']];
  return <><div className="head"><h1>عقد {l.code} <Badge v={l.status} map={STATUS} /></h1>
    <div className="no-print"><button className="btn ghost" onClick={() => print()}>طباعة ملخص العقد</button>{' '}
    {l.status === 'active' && <button className="btn" onClick={async () => {
      try { const d: Any = await post(`/leases/${l.id}/renew`, {}); notify('جُدّد العقد: ' + d.lease.code); go('/lease/' + d.lease.id); }
      catch (e) { notify((e as Error).message); } }}>تجديد ({money(l.renewal.newAnnualMinor)})</button>}</div></div>
    <section className="card print-area"><h3>ملخص عقد إيجار</h3>
      <div className="grid2">
        <div>
          <div className="row"><span>العقار / الوحدة</span><b>{l.property_name} · {l.unit_name}</b></div>
          <div className="row"><span>المستأجر</span><b>{l.tenant_name} <span dir="ltr">{l.tenant_phone}</span></b></div>
          <div className="row"><span>الفترة</span><b dir="ltr">{l.start_date} ← {l.end_date}</b></div>
          <div className="row"><span>الأجرة السنوية</span><b>{money(l.annual_rent_minor)}</b></div>
          <div className="row"><span>التأمين</span><b>{money(l.deposit_minor)}</b></div>
        </div><div>
          <div className="row"><span>طريقة الدفع</span><b>{FREQ[l.frequency]} × {l.installments_count}</b></div>
          <div className="row"><span>المحصّل</span><b>{money(l.collectedMinor)}</b></div>
          <div className="row"><span>الرصيد المتبقي</span><b>{money(l.balanceMinor)}</b></div>
          <div className="row"><span>المتأخرات</span><b className={l.arrearsMinor > 0 ? 'bad-text' : ''}>{money(l.arrearsMinor)}</b></div>
          <div className="row"><span>نسبة التحصيل للمستحق</span><b>{l.collectionRate}%</b></div>
        </div>
      </div>
      <small>ملخص إداري للتوثيق، وليس بديلًا عن عقد قانوني موقّع.</small>
      {l.termination && <div className="notice">أُنهي العقد بتاريخ {l.termination.date} — تسوية التأمين: استرداد {money(l.termination.settlement.refundMinor)}
        {l.termination.settlement.owedByTenantMinor > 0 && <> · على المستأجر {money(l.termination.settlement.owedByTenantMinor)}</>}</div>}
    </section>
    <div className="grid2">
      <section className="card"><h3>جدول الدفعات</h3>
        <table><thead><tr><th>#</th><th>الاستحقاق</th><th>المبلغ</th><th>المدفوع</th><th>الحالة</th><th>غرامة تأخير</th></tr></thead>
        <tbody>{l.installments.map((i: Any) => <tr key={i.id}><td>{i.seq}</td><td dir="ltr">{i.due_date}</td>
          <td>{money(i.amount_minor)}</td><td>{money(i.paidMinor)}</td><td><Badge v={i.status} map={ISTATUS} /></td>
          <td>{i.lateFeeMinor > 0 ? money(i.lateFeeMinor) : '—'}</td></tr>)}</tbody></table>
        <small>أعمار المتأخرات: 1–30 يوم {money(l.aging.d1_30)} · 31–60 {money(l.aging.d31_60)} · 61–90 {money(l.aging.d61_90)} · +90 {money(l.aging.d90plus)}</small>
      </section>
      <section className="card no-print"><h3>تسجيل دفعة</h3>
        <form className="form" onSubmit={async (e) => { e.preventDefault();
          await post(`/leases/${l.id}/payments`, { amountMinor: toMinor(pay.amount), method: pay.method, paidDate: pay.paidDate,
            chequeNumber: pay.chequeNumber, bank: pay.bank, chequeDate: pay.chequeDate || pay.paidDate });
          notify('سُجّلت الدفعة'); setPay({ ...pay, amount: '', chequeNumber: '' }); reload(); }}>
          <label>المبلغ<input required type="number" step="0.01" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
          <label>الطريقة<select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
            <option value="cash">نقدًا</option><option value="transfer">تحويل</option><option value="cheque">شيك</option></select></label>
          <label>تاريخ الدفع<input type="date" value={pay.paidDate} onChange={(e) => setPay({ ...pay, paidDate: e.target.value })} /></label>
          {pay.method === 'cheque' && <><label>رقم الشيك<input required value={pay.chequeNumber} onChange={(e) => setPay({ ...pay, chequeNumber: e.target.value })} /></label>
            <label>البنك<input value={pay.bank} onChange={(e) => setPay({ ...pay, bank: e.target.value })} /></label>
            <label>تاريخ الشيك<input type="date" value={pay.chequeDate} onChange={(e) => setPay({ ...pay, chequeDate: e.target.value })} /></label></>}
          <button className="btn">تسجيل</button></form>
        <h3>مستندات العقد</h3>
        {docLabels.map(([k, label]) => <label className="check" key={k}>
          <input type="checkbox" checked={!!docs[k]} onChange={async (e) => { await put(`/leases/${l.id}/documents`, { ...docs, [k]: e.target.checked }); reload(); }} /> {label}</label>)}
      </section>
    </div>
    <section className="card"><h3>الدفعات والشيكات</h3>
      {l.payments.length === 0 ? <Empty text="لا دفعات بعد" /> :
      <div className="table-wrap"><table><thead><tr><th>الإيصال</th><th>التاريخ</th><th>المبلغ</th><th>الطريقة</th><th>الشيك</th><th></th></tr></thead>
      <tbody>{l.payments.map((p: Any) => <tr key={p.id} className={p.voided ? 'voided' : ''}><td>{p.receipt_code}</td>
        <td dir="ltr">{p.paid_date}</td><td>{money(p.amount_minor)}</td>
        <td>{p.method === 'cheque' ? 'شيك' : p.method === 'cash' ? 'نقدًا' : 'تحويل'}</td>
        <td>{p.method === 'cheque' ? <>{p.cheque_number} · {p.bank} <Badge v={p.cheque_status} map={CHEQUE} /></> : '—'}</td>
        <td className="no-print">
          <button className="ghost small" onClick={async () => setReceipt(await api(`/payments/${p.id}/receipt`))}>إيصال QR</button>{' '}
          {p.method === 'cheque' && !p.voided && <>
            {p.cheque_status === 'pending' && <button className="ghost small" onClick={async () => { await patch(`/payments/${p.id}/cheque`, { status: 'deposited' }); reload(); }}>إيداع</button>}
            {p.cheque_status === 'deposited' && <><button className="ghost small" onClick={async () => { await patch(`/payments/${p.id}/cheque`, { status: 'cleared' }); reload(); }}>تحصيل</button>{' '}
              <button className="ghost small danger" onClick={async () => { await patch(`/payments/${p.id}/cheque`, { status: 'bounced' }); notify('سُجّل الشيك مرتجعًا'); reload(); }}>ارتجاع</button></>}
            {p.cheque_status === 'bounced' && <button className="ghost small" onClick={async () => { await patch(`/payments/${p.id}/cheque`, { status: 'replaced' }); reload(); }}>استبدال</button>}
          </>}{' '}
          {!p.voided && <button className="ghost small danger" onClick={async () => { await post(`/payments/${p.id}/void`, {}); reload(); }}>إلغاء</button>}
        </td></tr>)}</tbody></table></div>}
    </section>
    {l.status === 'active' && <section className="card no-print"><h3>إنهاء العقد وتسوية التأمين</h3>
      <form className="form inline" onSubmit={async (e) => { e.preventDefault();
        if (!confirm('إنهاء العقد وتحرير الوحدة؟')) return;
        const d: Any = await post(`/leases/${l.id}/terminate`, { deductions: toMinor(deduct.amount) > 0 ? [{ label: deduct.label, amountMinor: toMinor(deduct.amount) }] : [] });
        notify('أُنهي العقد — الاسترداد ' + money(d.settlement.refundMinor)); reload(); }}>
        <input value={deduct.label} onChange={(e) => setDeduct({ ...deduct, label: e.target.value })} placeholder="بند الخصم" />
        <input type="number" placeholder="مبلغ الخصم من التأمين" value={deduct.amount} onChange={(e) => setDeduct({ ...deduct, amount: e.target.value })} />
        <button className="btn danger-btn">إنهاء وتسوية</button></form>
      <small>تُخصم المتأخرات المستحقة من التأمين تلقائيًا في التسوية.</small></section>}
    {receipt && <div className="modal" onClick={() => setReceipt(null)}><div className="card receipt" onClick={(e) => e.stopPropagation()}>
      <h3>إيصال {receipt.receipt.receipt_code}</h3><img src={receipt.qr} alt="QR" width={180} />
      <div className="row"><span>المستأجر</span><b>{receipt.receipt.tenant_name}</b></div>
      <div className="row"><span>العقد / الوحدة</span><b>{receipt.receipt.lease_code} · {receipt.receipt.unit_name}</b></div>
      <div className="row"><span>المبلغ</span><b>{money(receipt.receipt.amount_minor)}</b></div>
      <button className="btn" onClick={() => print()}>طباعة</button></div></div>}
  </>;
}

function Maintenance({ money, notify }: Any) {
  const { data, reload } = useLoad<Any>('/maintenance');
  const units = useLoad<Any>('/units');
  const [f, setF] = useState({ unitId: '', title: '', description: '', priority: 'normal', assignee: '' });
  if (!data || !units.data) return <Loading />;
  return <><div className="head"><h1>الصيانة</h1></div>
    <form className="card form inline" onSubmit={async (e) => { e.preventDefault();
      await post('/maintenance', { ...f, unitId: Number(f.unitId || units.data!.units[0]?.id) });
      setF({ ...f, title: '', description: '' }); notify('أُنشئ طلب الصيانة'); reload(); }}>
      <select value={f.unitId} onChange={(e) => setF({ ...f, unitId: e.target.value })}>
        {units.data.units.map((u: Any) => <option key={u.id} value={u.id}>{u.property_name} — {u.name}</option>)}</select>
      <input required placeholder="عنوان الطلب" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      <input placeholder="الوصف" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
        {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <input placeholder="المسند إليه" value={f.assignee} onChange={(e) => setF({ ...f, assignee: e.target.value })} />
      <button className="btn">طلب جديد</button></form>
    <div className="card table-wrap"><table><thead><tr><th>الطلب</th><th>الوحدة</th><th>الأولوية</th><th>الحالة</th><th>المهلة</th><th>الكلفة</th><th>المصدر</th><th></th></tr></thead>
      <tbody>{data.tickets.map((m: Any) => <tr key={m.id}><td>{m.title}{m.description && <small className="block">{m.description}</small>}</td>
        <td>{m.property_name} · {m.unit_name}</td><td><Badge v={m.priority} map={PRIORITY} /></td>
        <td><Badge v={m.status} map={MSTATUS} /></td>
        <td dir="ltr">{m.due_date}{m.breached && <span className="badge bad">متجاوز</span>}</td>
        <td>{m.cost_minor ? money(m.cost_minor) : '—'}</td><td>{m.reported_by === 'tenant' ? 'المستأجر' : 'المالك'}</td>
        <td>{m.status !== 'done' && m.status !== 'cancelled' && <>
          {m.status === 'open' && <button className="ghost small" onClick={async () => { await put('/maintenance/' + m.id, { ...m, status: 'in_progress' }); reload(); }}>بدء</button>}{' '}
          <button className="ghost small" onClick={async () => {
            const cost = prompt('كلفة الإصلاح (اتركها فارغة إن لا كلفة)', '');
            await put('/maintenance/' + m.id, { ...m, status: 'done', costMinor: toMinor(cost || '0') });
            notify('أُنجز الطلب'); reload(); }}>إنجاز</button></>}</td></tr>)}</tbody></table>
      {data.tickets.length === 0 && <Empty text="لا طلبات صيانة" />}</div></>;
}

function Reports({ money, notify }: Any) {
  const expenses = useLoad<Any>('/expenses');
  const props = useLoad<Any>('/properties');
  const notifs = useLoad<Any>('/notifications');
  const auditLog = useLoad<Any>('/audit');
  const [f, setF] = useState({ propertyId: '', category: 'صيانة', amount: '', expenseDate: today(), notes: '' });
  if (!expenses.data || !props.data) return <Loading />;
  return <><div className="head"><h1>التقارير والمصاريف</h1>
    <button className="btn" onClick={() => downloadCsv('/reports/rent-roll.csv', 'sakan-rent-roll.csv').catch((e) => notify(e.message))}>تنزيل كشف الإيجارات CSV</button></div>
    <form className="card form inline" onSubmit={async (e) => { e.preventDefault();
      await post('/expenses', { ...f, propertyId: Number(f.propertyId || props.data!.properties[0]?.id), amountMinor: toMinor(f.amount) });
      setF({ ...f, amount: '', notes: '' }); notify('سُجّل المصروف'); expenses.reload(); props.reload(); }}>
      <select value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}>
        {props.data.properties.map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <input placeholder="التصنيف" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
      <input required type="number" placeholder="المبلغ" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
      <input type="date" value={f.expenseDate} onChange={(e) => setF({ ...f, expenseDate: e.target.value })} />
      <input placeholder="ملاحظات" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      <button className="btn">تسجيل مصروف</button></form>
    <div className="grid2">
      <section className="card"><h3>المصاريف</h3>
        {expenses.data.expenses.map((e: Any) => <div className="row" key={e.id}><span>{e.property_name} · {e.category} · {e.expense_date}</span>
          <b>{money(e.amount_minor)}</b><button className="ghost small danger" onClick={async () => { await del('/expenses/' + e.id); expenses.reload(); }}>حذف</button></div>)}
        {expenses.data.expenses.length === 0 && <Empty text="لا مصاريف" />}</section>
      <section className="card"><h3>عائد العقارات</h3>
        {props.data.properties.map((p: Any) => <div className="row" key={p.id}><span>{p.name}</span>
          <b>{money(p.yield.netMinor)} ({p.yield.marginPct}%)</b></div>)}</section>
      <section className="card"><h3>سجل الإشعارات</h3>
        {(notifs.data?.notifications || []).slice(0, 12).map((n: Any) => <div className="row sub" key={n.id}><span>{n.message}</span><small>{n.created_at}</small></div>)}</section>
      <section className="card"><h3>سجل التدقيق</h3>
        {(auditLog.data?.audit || []).slice(0, 12).map((a: Any) => <div className="row sub" key={a.id}><span dir="ltr">{a.action}</span><small>{a.detail}</small></div>)}</section>
    </div></>;
}

function Settings({ user, setUser, notify }: Any) {
  const [f, setF] = useState({ name: user.name, city: user.city || '', currency: user.currency || 'ILS',
    lateFeeType: user.late_fee_type || 'none', lateFeeValue: String(user.late_fee_type === 'flat' ? (user.late_fee_value || 0) / 100 : user.late_fee_value || 0),
    lateFeeCap: String((user.late_fee_cap || 0) / 100), graceDays: String(user.grace_days ?? 5) });
  return <><div className="head"><h1>الإعدادات</h1></div>
    <form className="card form narrow" onSubmit={async (e) => { e.preventDefault();
      const d: Any = await put('/settings', { ...f,
        lateFeeValue: f.lateFeeType === 'flat' ? toMinor(f.lateFeeValue) : Number(f.lateFeeValue),
        lateFeeCap: toMinor(f.lateFeeCap), graceDays: Number(f.graceDays) });
      setUser(d.user); notify('حُفظت الإعدادات'); }}>
      <label>الاسم<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>المدينة<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
      <label>العملة<select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
        {['ILS', 'JOD', 'USD', 'EGP', 'SAR', 'AED'].map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>غرامة التأخير<select value={f.lateFeeType} onChange={(e) => setF({ ...f, lateFeeType: e.target.value })}>
        <option value="none">بدون غرامة</option><option value="flat">مبلغ ثابت</option><option value="percent">نسبة من المستحق %</option></select></label>
      {f.lateFeeType !== 'none' && <>
        <label>{f.lateFeeType === 'flat' ? 'قيمة الغرامة' : 'النسبة %'}<input type="number" step="0.5" value={f.lateFeeValue} onChange={(e) => setF({ ...f, lateFeeValue: e.target.value })} /></label>
        <label>سقف الغرامة (0 = بلا سقف)<input type="number" value={f.lateFeeCap} onChange={(e) => setF({ ...f, lateFeeCap: e.target.value })} /></label></>}
      <label>أيام السماح بعد الاستحقاق<input type="number" min="0" value={f.graceDays} onChange={(e) => setF({ ...f, graceDays: e.target.value })} /></label>
      <button className="btn">حفظ</button>
      <small>رابط بوابة المستأجر: <span dir="ltr">#/tenant/{user.slug}</span> — يشاركه المالك مع مستأجريه مع رمز العقد.</small>
    </form></>;
}

function TenantPortal({ slug, notify }: { slug: string; notify: (m: string) => void }) {
  const [f, setF] = useState({ phone: '', code: '' });
  const [data, setData] = useState<Any | null>(null);
  const [error, setError] = useState('');
  const [maint, setMaint] = useState({ title: '', description: '', priority: 'normal' });
  const lookup = async (e?: React.FormEvent) => {
    e?.preventDefault(); setError('');
    try { setData(await post('/public/tenant/' + slug, f)); }
    catch (err) { setData(null); setError((err as Error).message); }
  };
  const money = (m: number) => fmtMoney(m || 0);
  return <div className="auth portal"><div className="card form wide">
    <div className="brand">🏠 سكن — بوابة المستأجر</div>
    <p>أدخل رقم هاتفك ورمز عقدك لعرض جدول دفعاتك ورصيدك وطلب الصيانة.</p>
    <form className="form" onSubmit={lookup}>
      <label>رقم الهاتف<input required dir="ltr" placeholder="0599…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      <label>رمز العقد<input required dir="ltr" placeholder="SK-DEMO01" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
      {error && <div className="error">{error}</div>}
      <button className="btn big">عرض عقدي</button>
      <small>تجريبي: الهاتف 0599100001 والرمز SK-DEMO01</small>
    </form>
    {data && <div>
      <h3>{data.lease.propertyName} · {data.lease.unitName} — {data.lease.tenantName}</h3>
      <div className="row"><span>الفترة</span><b dir="ltr">{data.lease.startDate} ← {data.lease.endDate}</b></div>
      <div className="row"><span>المدفوع</span><b>{money(data.lease.collectedMinor)}</b></div>
      <div className="row"><span>الرصيد المتبقي</span><b>{money(data.lease.balanceMinor)}</b></div>
      {data.lease.arrearsMinor > 0 && <div className="notice">متأخرات مستحقة: {money(data.lease.arrearsMinor)}</div>}
      <table><thead><tr><th>#</th><th>الاستحقاق</th><th>المبلغ</th><th>المدفوع</th><th>الحالة</th></tr></thead>
        <tbody>{data.lease.installments.map((i: Any) => <tr key={i.id}><td>{i.seq}</td><td dir="ltr">{i.due_date}</td>
          <td>{money(i.amount_minor)}</td><td>{money(i.paidMinor)}</td><td><Badge v={i.status} map={ISTATUS} /></td></tr>)}</tbody></table>
      <h3>طلب صيانة</h3>
      <form className="form" onSubmit={async (e) => { e.preventDefault();
        await post(`/public/tenant/${slug}/maintenance`, { ...f, ...maint });
        setMaint({ title: '', description: '', priority: 'normal' }); notify('أُرسل طلب الصيانة'); lookup(); }}>
        <input required placeholder="عنوان المشكلة" value={maint.title} onChange={(e) => setMaint({ ...maint, title: e.target.value })} />
        <input placeholder="تفاصيل إضافية" value={maint.description} onChange={(e) => setMaint({ ...maint, description: e.target.value })} />
        <select value={maint.priority} onChange={(e) => setMaint({ ...maint, priority: e.target.value })}>
          {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn">إرسال الطلب</button></form>
      {data.maintenance.map((m: Any) => <div className="row" key={m.id}><span>{m.title}</span>
        <Badge v={m.priority} map={PRIORITY} /><Badge v={m.status} map={MSTATUS} /></div>)}
    </div>}
    <a href="#/">عودة للرئيسية</a>
  </div></div>;
}
