// 雲端資料層（Supabase）。把資料庫的列轉成前端 store 的形狀，store 改動後比對差異、只上傳有變的列。
import { CLOUD } from './config.js';

let sb = null;
export let companyId = null;
export let me = null;          // { member_id, roles, name, tax_id }
let snap = new Map();          // `${table}|${key}` → JSON 字串（上次同步後的樣子）
let queue = Promise.resolve();
let lastLoad = 0;
export const status = { saving: false, error: '' };

const PROFILE_KEYS = ['title', 'lang', 'startDate', 'endDate', 'phone', 'note'];
const EMP_TOP = ['id', 'name', 'active', 'memberId', 'lineBound'];

function loadScript(src) {
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('載入失敗 ' + src)); document.head.append(s); });
}
export async function client() {
  if (sb) return sb;
  if (!window.supabase) await loadScript('app/vendor/supabase.js');
  sb = window.supabase.createClient(CLOUD.url, CLOUD.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  return sb;
}
const must = ({ data, error }) => { if (error) throw new Error(zhError(error)); return data; };
export function zhError(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Email 或密碼不對';
  if (/Email not confirmed/i.test(m)) return '請先到信箱點確認信的連結';
  if (/User already registered/i.test(m)) return '這個 Email 已經註冊過，請直接登入';
  if (/Password should be at least/i.test(m)) return '密碼至少要 8 個字';
  if (/row-level security|permission denied/i.test(m)) return '你沒有這個權限';
  if (/Failed to fetch|NetworkError/i.test(m)) return '連不上網路，請稍後再試';
  return m;
}

// ───── 登入 ─────
export async function session() { const c = await client(); return (await c.auth.getSession()).data.session; }
export async function signIn(email, password) { const c = await client(); must(await c.auth.signInWithPassword({ email, password })); }
export async function signUp(email, password) {
  const c = await client();
  const d = must(await c.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
  return !!d.session; // false＝要先收確認信
}
export async function resetPassword(email) { const c = await client(); must(await c.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); }
export async function signOut() { const c = await client(); await c.auth.signOut(); localStorage.removeItem('xiaodian-hr-company'); }
export async function myCompanies() { const c = await client(); return must(await c.rpc('core_my_companies')); }
export async function createCompany(name, taxId, displayName) {
  const c = await client();
  return must(await c.rpc('core_create_company', { p_name: name, p_tax_id: taxId || '', p_display_name: displayName, p_product: 'hr' }));
}

// 一次抓完（Supabase 每次最多回 1000 列）
async function all(q) {
  const out = []; const N = 1000;
  for (let from = 0; ; from += N) {
    const rows = must(await q().range(from, from + N - 1));
    out.push(...rows);
    if (rows.length < N) return out;
  }
}

// ───── 讀取：資料庫 → store ─────
export async function load(store, cid, months = 14) {
  const c = await client();
  companyId = cid;
  const since = new Date(); since.setMonth(since.getMonth() - months); since.setDate(1);
  const sinceD = since.toISOString().slice(0, 10);
  const comps = await myCompanies();
  me = comps.find((x) => x.company_id === cid);
  if (!me) throw new Error('找不到這家公司，或你已不是成員');
  const isHr = me.roles.includes('owner') || me.roles.includes('hr');
  const eq = (t, sel = '*') => () => c.from(t).select(sel).eq('company_id', cid);
  const [comp, settings, emps, pays, sched, att, leaves, adj, ota, runs, members] = await Promise.all([
    c.from('core_companies').select('id,name,tax_id').eq('id', cid).single().then(must),
    c.from('hr_settings').select('settings').eq('company_id', cid).maybeSingle().then(must),
    all(eq('hr_employees')),
    isHr ? all(eq('hr_employee_pay')) : [],
    all(() => eq('hr_schedule')().gte('date', sinceD)),
    all(() => eq('hr_attendance')().gte('date', sinceD)),
    all(eq('hr_leaves')),
    isHr ? all(eq('hr_adjustments')) : [],
    all(eq('hr_overtime_approvals')),
    all(eq('hr_payroll_runs')),
    all(() => c.from('core_members').select('id,line_user_id').eq('company_id', cid)),
  ]);
  const payOf = Object.fromEntries(pays.map((p) => [p.employee_id, p.pay]));
  const lineOf = Object.fromEntries(members.map((m) => [m.id, !!m.line_user_id]));
  const s = settings?.settings || {};
  const next = {
    company: { shifts: [], ruleOverrides: {}, annualLeaveSystem: 'anniversary', payday: 5, otUnitMinutes: 30, ...s, name: comp.name, taxId: comp.tax_id || '' },
    employees: emps.map((e) => ({ ...(payOf[e.id] || {}), ...e.profile, id: e.id, name: e.name, active: e.active, memberId: e.member_id, lineBound: lineOf[e.member_id] || false }))
      .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || '')),
    schedule: {},
    punches: att.map((a) => ({ id: a.id, empId: a.employee_id, date: a.date, in: a.in_time || undefined, out: a.out_time || undefined, method: a.method || '', note: a.note || undefined })),
    leaves: leaves.map((l) => ({ id: l.id, empId: l.employee_id, type: l.type, date: l.date, hours: +l.hours, reason: l.reason || '', status: l.status, via: l.requested_via })),
    bonuses: adj.filter((a) => a.kind === 'bonus').map((a) => ({ id: a.id, empId: a.employee_id, month: a.month, name: a.name, amount: +a.amount })),
    deductions: adj.filter((a) => a.kind === 'deduction').map((a) => ({ id: a.id, empId: a.employee_id, month: a.month, name: a.name, amount: +a.amount })),
    cashouts: adj.filter((a) => a.kind === 'cashout').map((a) => ({ id: a.id, empId: a.employee_id, month: a.month, days: +a.days })),
    overtimeApprovals: ota.map((o) => ({ id: o.id, empId: o.employee_id, date: o.date, minutes: o.minutes, status: o.status, note: o.note })),
    closedMonths: runs.filter((r) => r.status === 'closed').map((r) => r.month),
    ui: store.ui || {},
    _cloud: { role: me.roles, isHr, since: sinceD },
  };
  for (const r of sched) (next.schedule[r.employee_id] ||= {})[r.date] = { shiftId: r.shift_id, type: r.type };
  for (const k of Object.keys(store)) delete store[k];
  Object.assign(store, next);
  snap = rowsOf(store);
  lastLoad = Date.now();
  localStorage.setItem('xiaodian-hr-company', cid);
  return store;
}
export const stale = () => Date.now() - lastLoad > 60_000;

// ───── store → 資料庫的列 ─────
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const newId = () => crypto.randomUUID();
function ensureIds(store) {
  for (const k of ['employees', 'punches', 'leaves', 'bonuses', 'deductions', 'cashouts', 'overtimeApprovals']) {
    for (const r of store[k] || []) if (!r.id || !uuidRe.test(r.id)) {
      const old = r.id; r.id = newId();
      if (k === 'employees' && old) remapEmp(store, old, r.id);
    }
  }
}
function remapEmp(store, from, to) {
  for (const k of ['punches', 'leaves', 'bonuses', 'deductions', 'cashouts', 'overtimeApprovals']) for (const r of store[k] || []) if (r.empId === from) r.empId = to;
  if (store.schedule?.[from]) { store.schedule[to] = store.schedule[from]; delete store.schedule[from]; }
}
const clean = (o) => JSON.parse(JSON.stringify(o)); // 去掉 undefined

function rowsOf(store) {
  const m = new Map();
  const put = (t, key, row) => m.set(`${t}|${key}`, JSON.stringify(row));
  const cid = companyId;
  const { name, taxId, ...settings } = store.company;
  put('core_companies', cid, { id: cid, name, tax_id: taxId || null });
  put('hr_settings', cid, { company_id: cid, settings: clean(settings) });
  const empIds = new Set(store.employees.map((e) => e.id));
  for (const e of store.employees) {
    const profile = {}; const pay = {};
    for (const [k, v] of Object.entries(e)) {
      if (EMP_TOP.includes(k)) continue;
      (PROFILE_KEYS.includes(k) ? profile : pay)[k] = v;
    }
    put('hr_employees', e.id, { id: e.id, company_id: cid, name: e.name, active: e.active !== false, profile: clean(profile) });
    if (store._cloud?.isHr) put('hr_employee_pay', e.id, { employee_id: e.id, company_id: cid, pay: clean(pay) });
  }
  for (const [emp, days] of Object.entries(store.schedule || {})) {
    if (!empIds.has(emp)) continue;
    for (const [date, d] of Object.entries(days)) if (d) put('hr_schedule', `${emp},${date}`, { company_id: cid, employee_id: emp, date, shift_id: d.shiftId ?? null, type: d.type || 'work' });
  }
  for (const p of store.punches) if (empIds.has(p.empId)) put('hr_attendance', `${p.empId},${p.date}`, { id: p.id, company_id: cid, employee_id: p.empId, date: p.date, in_time: p.in || null, out_time: p.out || null, method: p.method || null, note: p.note || null });
  for (const l of store.leaves) if (empIds.has(l.empId)) put('hr_leaves', l.id, { id: l.id, company_id: cid, employee_id: l.empId, type: l.type, date: l.date, hours: l.hours, reason: l.reason || null, status: l.status, requested_via: l.via || 'web' });
  if (store._cloud?.isHr) {
    for (const b of store.bonuses) if (empIds.has(b.empId)) put('hr_adjustments', b.id, { id: b.id, company_id: cid, employee_id: b.empId, month: b.month, kind: 'bonus', name: b.name || null, amount: b.amount || 0, days: null });
    for (const b of store.deductions) if (empIds.has(b.empId)) put('hr_adjustments', b.id, { id: b.id, company_id: cid, employee_id: b.empId, month: b.month, kind: 'deduction', name: b.name || null, amount: b.amount || 0, days: null });
    for (const b of store.cashouts) if (empIds.has(b.empId)) put('hr_adjustments', b.id, { id: b.id, company_id: cid, employee_id: b.empId, month: b.month, kind: 'cashout', name: '特休折現', amount: 0, days: b.days || 0 });
  }
  for (const o of store.overtimeApprovals || []) if (empIds.has(o.empId)) put('hr_overtime_approvals', o.id, { id: o.id, company_id: cid, employee_id: o.empId, date: o.date, minutes: o.minutes ?? null, status: o.status || 'pending', note: o.note || null });
  return m;
}

const ORDER = ['core_companies', 'hr_settings', 'hr_employees', 'hr_employee_pay', 'hr_schedule', 'hr_attendance', 'hr_leaves', 'hr_adjustments', 'hr_overtime_approvals'];
const CONFLICT = { core_companies: 'id', hr_settings: 'company_id', hr_employees: 'id', hr_employee_pay: 'employee_id', hr_schedule: 'employee_id,date', hr_attendance: 'employee_id,date', hr_leaves: 'id', hr_adjustments: 'id', hr_overtime_approvals: 'id' };

async function pushDiff(store) {
  const c = await client();
  ensureIds(store);
  const now = rowsOf(store);
  const ups = {}; const dels = {};
  for (const [k, v] of now) if (snap.get(k) !== v) { const t = k.split('|')[0]; (ups[t] ||= []).push(JSON.parse(v)); }
  for (const [k, v] of snap) if (!now.has(k)) { const t = k.split('|')[0]; (dels[t] ||= []).push(JSON.parse(v)); }
  if (!Object.keys(ups).length && !Object.keys(dels).length) return 0;
  let n = 0;
  // 刪除：子表先刪
  for (const t of [...ORDER].reverse()) for (const r of dels[t] || []) {
    let q = c.from(t).delete().eq('company_id', companyId);
    if (t === 'hr_schedule' || t === 'hr_attendance') q = q.eq('employee_id', r.employee_id).eq('date', r.date);
    else if (t === 'hr_employee_pay') q = q.eq('employee_id', r.employee_id);
    else q = q.eq('id', r.id);
    must(await q); n++;
  }
  for (const t of ORDER) if (ups[t]?.length) {
    if (t === 'core_companies') must(await c.from(t).update({ name: ups[t][0].name, tax_id: ups[t][0].tax_id }).eq('id', companyId));
    else must(await c.from(t).upsert(ups[t], { onConflict: CONFLICT[t] }));
    n += ups[t].length;
  }
  snap = now;
  return n;
}

// 依序同步（不會兩個同時跑）
export function sync(store, onState) {
  queue = queue.then(async () => {
    status.saving = true; onState?.();
    try { await pushDiff(store); status.error = ''; }
    catch (e) {
      status.error = zhError(e);
      // 被資料庫擋下（已結算、沒權限）：重新讀雲端資料，畫面回到正確狀態
      try { await load(store, companyId); status.reverted = true; } catch {}
    }
    status.saving = false; onState?.(); status.reverted = false;
  });
  return queue;
}
export const flush = () => queue;

// ───── 動作 ─────
export async function closeMonth(month, totals, slips) {
  const c = await client();
  await flush();
  return must(await c.rpc('hr_close_month', { p_company: companyId, p_month: month, p_totals: totals, p_slips: slips }));
}
export async function reopenMonth(month) { const c = await client(); await flush(); must(await c.rpc('hr_reopen_month', { p_company: companyId, p_month: month })); }
export async function createInvite(employeeId) { const c = await client(); await flush(); return must(await c.rpc('hr_create_invite', { p_employee: employeeId })); }
