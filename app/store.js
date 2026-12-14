// 試用版資料層：存在瀏覽器 localStorage。正式版換成雲端資料庫（同一組函式介面）。
const KEY = 'xiaodian-hr-v1';
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 10));
import { isCloud } from './config.js';
import * as cloud from './cloud.js';

function demo() {
  const today = new Date();
  const emps = [
    { id: 'e1', name: '王店長', title: '店長', payType: 'monthly', baseSalary: 38000, startDate: '2021-03-01', dependents: 2, pensionSelfRate: 0.06, lang: 'zh',
      allowances: [{ code: 'meal', name: '伙食津貼', amount: 3000, regular: true }, { code: 'duty', name: '主管加給', amount: 3000, regular: true }, { code: 'attendance', name: '全勤獎金', amount: 2000, regular: false }] },
    { id: 'e2', name: '林師傅', title: '廚師', payType: 'monthly', baseSalary: 33000, startDate: '2023-08-15', dependents: 1, pensionSelfRate: 0, lang: 'zh',
      allowances: [{ code: 'meal', name: '伙食津貼', amount: 3000, regular: true }, { code: 'attendance', name: '全勤獎金', amount: 1500, regular: false }] },
    { id: 'e3', name: '陳小美', title: '外場', payType: 'monthly', baseSalary: 30900, startDate: '2025-10-01', dependents: 0, pensionSelfRate: 0, lang: 'zh',
      allowances: [{ code: 'meal', name: '伙食津貼', amount: 2400, regular: true }, { code: 'attendance', name: '全勤獎金', amount: 1000, regular: false }] },
    { id: 'e4', name: 'Siti', title: '廚房助手', payType: 'monthly', baseSalary: 30900, startDate: '2026-02-10', dependents: 0, pensionSelfRate: 0, lang: 'id', residency: 'nonresident', pensionEnrolled: false,
      allowances: [{ code: 'meal', name: '伙食津貼', amount: 2000, regular: true }] },
    { id: 'e5', name: '張同學', title: '兼職外場', payType: 'hourly', hourlyRate: 210, expectedMonthlyHours: 80, startDate: '2026-07-01', dependents: 0, pensionSelfRate: 0, lang: 'zh', healthInsured: false, allowances: [] },
  ];
  const shifts = [
    { id: 's1', name: '全日班', start: '10:00', end: '19:00', breakMinutes: 60 },
    { id: 's2', name: '晚班', start: '14:00', end: '22:00', breakMinutes: 30 },
    { id: 's3', name: '午餐班', start: '11:00', end: '15:00', breakMinutes: 0 },
  ];
  const schedule = {};
  const punches = [];
  const iso = (d) => d.toISOString().slice(0, 10);
  const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const rnd = (seed) => { const x = Math.sin(seed) * 10000; return x - Math.floor(x); };
  let seed = 1;
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let d = new Date(start); d < midnight; d.setDate(d.getDate() + 1)) {
    const date = iso(new Date(d.getTime() - d.getTimezoneOffset() * 60000));
    const w = d.getDay();
    for (const e of emps) {
      seed++;
      if (e.id === 'e5') {
        if ([2, 4, 6].includes(w)) {
          (schedule.e5 ||= {})[date] = { shiftId: 's3', type: 'work' };
          punches.push({ empId: 'e5', date, in: '10:5' + Math.floor(rnd(seed) * 9), out: '15:0' + Math.floor(rnd(seed + 1) * 9), method: 'LINE GPS' });
        }
        continue;
      }
      if (e.id === 'e2') {
        // 廚師：晚班，週一休息日、週日例假
        if (w === 1) { (schedule.e2 ||= {})[date] = { shiftId: null, type: 'rest' }; continue; }
        if (w === 0) continue;
        (schedule.e2 ||= {})[date] = { shiftId: 's2', type: w === 6 ? 'work' : 'work' };
        if (w === 6) schedule.e2[date] = { shiftId: 's2', type: 'work' };
      }
      if (w === 0 || (w === 6 && e.id !== 'e2')) {
        // 王店長每月第一個週六出勤（休息日加班示範）
        if (e.id === 'e1' && w === 6 && d.getDate() <= 7) {
          (schedule.e1 ||= {})[date] = { shiftId: 's1', type: 'rest' };
          punches.push({ empId: 'e1', date, in: '09:58', out: '19:10', method: 'LINE GPS' });
        }
        continue;
      }
      const sh = e.id === 'e2' ? shifts[1] : shifts[0];
      const late = rnd(seed) < 0.06;
      const ot = rnd(seed + 7) < 0.2;
      const inT = late ? addMin(sh.start, 12) : addMin(sh.start, -Math.floor(rnd(seed + 3) * 8));
      const outT = ot ? addMin(sh.end, 120) : addMin(sh.end, Math.floor(rnd(seed + 5) * 6));
      if (e.id === 'e3' && rnd(seed + 11) < 0.04) { punches.push({ empId: e.id, date, in: inT, method: 'LINE GPS' }); continue; }
      punches.push({ empId: e.id, date, in: inT, out: outT, method: 'LINE GPS' });
    }
  }
  const loc = (d) => iso(new Date(d.getTime() - d.getTimezoneOffset() * 60000));
  const thisMonth = loc(today).slice(0, 8);
  const leaves = [
    { id: uid(), empId: 'e3', type: 'personal', date: thisMonth + '03', hours: 4, reason: '家裡有事', status: 'approved' },
    { id: uid(), empId: 'e2', type: 'annual', date: thisMonth + '09', hours: 8, reason: '', status: 'approved' },
    { id: uid(), empId: 'e4', type: 'sick', date: thisMonth + '11', hours: 8, reason: '感冒', status: 'approved' },
    { id: uid(), empId: 'e1', type: 'annual', date: loc(new Date(today.getTime() + 5 * 86400000)), hours: 8, reason: '帶小孩看醫生', status: 'pending' },
  ];
  return {
    company: { name: '好吃小館', taxId: '', payday: 5, annualLeaveSystem: 'anniversary', shifts, ruleOverrides: {}, otRequiresApproval: false },
    employees: emps, schedule, punches, leaves,
    bonuses: [], deductions: [], cashouts: [], closedMonths: [], overtimeApprovals: [], ui: {},
  };
}
function addMin(t, m) {
  let x = +t.slice(0, 2) * 60 + +t.slice(3, 5) + m;
  x = (x + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s?.company) return s;
  } catch {}
  return demo();
}
export const store = isCloud() ? { company: { name: '', shifts: [] }, employees: [], schedule: {}, punches: [], leaves: [], bonuses: [], deductions: [], cashouts: [], closedMonths: [], overtimeApprovals: [], ui: {} } : load();
let onSync = null;
export const setSyncListener = (f) => (onSync = f);
export function save() {
  if (isCloud()) { if (cloud.companyId) cloud.sync(store, onSync); return; }
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {}
}
export function resetDemo() {
  const d = demo();
  for (const k of Object.keys(store)) delete store[k];
  Object.assign(store, d);
  save();
}
