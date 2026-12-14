import { rulesForMonth, NATIONAL_HOLIDAYS } from '../engine/rules.js';
import { computePayroll, employerSupplement, LEAVE_TYPES, insurableWage } from '../engine/payroll.js';
import { annualLeaveBalance, anniversaryGrants, LEAVE_LIMITS } from '../engine/leave.js';
import { checkSchedule, checkAttendance, shiftMinutes } from '../engine/compliance.js';
import { store, save, resetDemo, uid, setSyncListener } from './store.js';
import { isCloud, CLOUD } from './config.js';
import * as cloud from './cloud.js';
import { authFlow, closeAuth } from './auth.js';
const hrRole = () => !isCloud() || store._cloud?.isHr;

const ask = (m) => { try { return window.self !== window.top ? true : confirm(m); } catch { return true; } };
const todayStr = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => (n < 0 ? '-' : '') + 'NT$' + Math.abs(Math.round(n)).toLocaleString('zh-TW');
const multLabel = (m) => ({ 1: '1', [4 / 3]: '1⅓', [5 / 3]: '1⅔', [8 / 3]: '2⅔' })[m] || m.toFixed(2);
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const TYPE_NAME = { work: '工作日', rest: '休息日', regular: '例假', holiday: '國定假日', off: '不排班' };

let state = { month: store.ui?.month || defaultMonth(), view: location.hash.slice(1) || 'home', payEmp: null };

function defaultMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function daysIn(ym) {
  const [y, m] = ym.split('-').map(Number);
  const n = new Date(y, m, 0).getDate();
  return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`);
}
const wd = (date) => new Date(date + 'T00:00:00').getDay();
const rules = () => rulesForMonth(state.month, store.company.ruleOverrides);

/** 某員工某日的班表（沒排就用公司預設：週六休息日、週日例假） */
function shiftOf(empId, date) {
  const s = store.schedule[empId]?.[date];
  const holiday = NATIONAL_HOLIDAYS[date] || store.company.extraHolidays?.[date];
  if (s) return { ...s, holiday };
  const w = wd(date);
  const type = holiday ? 'holiday' : w === 0 ? 'regular' : w === 6 ? 'rest' : 'work';
  const def = store.company.shifts[0];
  const emp = store.employees.find((e) => e.id === empId);
  if (type === 'work' && emp?.payType !== 'hourly') return { shiftId: def.id, type, holiday };
  if (type === 'work') return { shiftId: null, type: 'off', holiday };
  return { shiftId: null, type, holiday };
}
function shiftDetail(empId, date) {
  const s = shiftOf(empId, date);
  const def = store.company.shifts.find((x) => x.id === s.shiftId);
  return def ? { date, type: s.type, start: def.start, end: def.end, breakMinutes: def.breakMinutes, name: def.name, holiday: s.holiday } : { date, type: s.type, holiday: s.holiday };
}
const toMin = (t) => (t ? +t.slice(0, 2) * 60 + +t.slice(3, 5) : null);

/** 由打卡紀錄算出當日實際工時（扣班別休息） */
function workedMinutes(empId, date) {
  const p = store.punches.find((x) => x.empId === empId && x.date === date);
  if (!p?.in || !p?.out) return 0;
  const sd = shiftDetail(empId, date);
  // 提早到不算工時（除非公司設定要算）
  let inM = toMin(p.in);
  if (sd.start && !store.company.countEarlyArrival && inM < toMin(sd.start) && toMin(sd.start) - inM < 180) inM = toMin(sd.start);
  let m = toMin(p.out) - inM;
  if (m < 0) m += 1440;
  const brk = sd.breakMinutes ?? (m >= 300 ? 60 : 0);
  m -= brk;
  // 加班需申請核准：未核准的超時只算到班表下班
  const rounding = store.company.otRequiresApproval;
  if (rounding && sd.start) {
    const plan = shiftMinutes(sd);
    const approved = store.overtimeApprovals?.find((o) => o.empId === empId && o.date === date && o.status === 'approved');
    if (!approved && m > plan) m = plan;
  }
  // 加班以單位計（預設 30 分鐘，未滿不計）
  const unit = store.company.otUnitMinutes ?? 30;
  if (sd.start && unit > 1) {
    const plan = shiftMinutes(sd);
    if (m > plan) m = plan + Math.floor((m - plan) / unit) * unit;
  }
  return Math.max(0, m);
}

function monthInput(emp) {
  const ym = state.month;
  const days = daysIn(ym).map((date) => {
    const sd = shiftDetail(emp.id, date);
    return { date, type: sd.type === 'off' ? 'work' : sd.type, workedMinutes: workedMinutes(emp.id, date) };
  });
  const leaves = store.leaves.filter((l) => l.empId === emp.id && l.status === 'approved' && l.date.startsWith(ym)).map((l) => ({ type: l.type, hours: l.hours }));
  const bonuses = store.bonuses.filter((b) => b.empId === emp.id && b.month === ym);
  const ytdBonus = store.bonuses.filter((b) => b.empId === emp.id && b.month.slice(0, 4) === ym.slice(0, 4) && b.month < ym).reduce((s, b) => s + b.amount, 0);
  const deductions = store.deductions.filter((d) => d.empId === emp.id && d.month === ym);
  // 月中到職/離職：勞保按日
  let insuredDays = 30;
  if (emp.startDate?.startsWith(ym)) insuredDays = 30 - +emp.startDate.slice(8) + 1;
  if (emp.endDate?.startsWith(ym)) insuredDays = Math.min(insuredDays, +emp.endDate.slice(8));
  const cash = store.cashouts.find((c) => c.empId === emp.id && c.month === ym);
  return { days, leaves, bonuses, ytdBonus, deductions, insuredDays, unusedAnnualLeaveDays: cash?.days || 0 };
}
const activeEmps = () => store.employees.filter((e) => e.active !== false);
function payrollAll() {
  const R = rules();
  return activeEmps().map((e) => ({ emp: e, res: computePayroll(e, monthInput(e), R) }));
}

// ───────── 外框 ─────────
const NAV = [
  ['grp', '日常'],
  ['home', 'layout-dashboard', '總覽'],
  ['schedule', 'calendar-days', '排班'],
  ['attendance', 'clock', '出勤打卡'],
  ['leave', 'palmtree', '請假', () => store.leaves.filter((l) => l.status === 'pending').length],
  ['grp', '月底'],
  ['payroll', 'wallet', '算薪水'],
  ['insurance', 'shield-check', '勞健保・勞退'],
  ['compliance', 'clipboard-check', '勞檢合規', () => complianceIssues().filter((i) => i.level === 'error').length],
  ['grp', '管理'],
  ['employees', 'users', '員工'],
  ['punch', 'smartphone', '員工打卡預覽'],
  ['settings', 'settings', '公司設定'],
];
function renderNav() {
  $('#nav').innerHTML = NAV.map(([k, i, t, badge]) => {
    if (k === 'grp') return `<div class="grp">${i}</div>`;
    if (!hrRole() && ['payroll', 'insurance'].includes(k)) return '';
    const n = badge?.() || 0;
    return `<a href="#${k}" class="${state.view === k ? 'on' : ''}">${ic(i)}${t}${n ? `<span class="badge">${n}</span>` : ''}</a>`;
  }).join('') + (isCloud() ? `<div class="plan cloud"><b id="syncState">${syncText()}</b>${esc(store.company.name)}・${store.employees.filter((e) => e.active !== false).length} 位員工${store.employees.filter((e) => e.active !== false).length <= 3 ? '（免費方案）' : ''}</div>` : `<div class="plan"><b>試用版</b>資料只存在這台瀏覽器。正式版雲端同步、員工用 LINE 打卡。</div>`);
  $('#companyName').textContent = store.company.name;
  const logo = new Image();
  logo.onload = () => { $('#logo').innerHTML = ''; $('#logo').append(logo); };
  logo.src = ART('logo_hr');
}
function monthPicker() {
  const [y, m] = state.month.split('-');
  return `<span class="month no-print"><button data-mon="-1" aria-label="上個月">${ic('chevron-left')}</button><b>${y} 年 ${+m} 月</b><button data-mon="1" aria-label="下個月">${ic('chevron-right')}</button></span>`;
}
function bindMonth() {
  document.querySelectorAll('[data-mon]').forEach((b) => (b.onclick = () => {
    const [y, m] = state.month.split('-').map(Number);
    const d = new Date(y, m - 1 + +b.dataset.mon, 1);
    state.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    store.ui = { month: state.month }; save(); render();
  }));
}
const ic = (n) => `<i data-lucide="${n}"></i>`;
const syncText = () => (cloud.status.error ? '⚠ 沒有存到：' + cloud.status.error : cloud.status.saving ? '儲存中…' : '已同步到雲端');
setSyncListener(() => {
  const el = document.getElementById('syncState');
  if (el) { el.textContent = syncText(); el.parentElement.classList.toggle('err', !!cloud.status.error); }
  if (cloud.status.error) toast('沒有存到：' + cloud.status.error);
  if (cloud.status.reverted && !document.querySelector('#modal:not(.hidden)')) render();
});
const ART = (name) => `art/${name}.png`;
const artImg = (name, alt = '') => `<img src="${ART(name)}" alt="${alt}" onerror="this.remove()">`;
const initials = (n) => esc(String(n || '?').trim().slice(0, 1));
const person = (e, sub) => `<span class="person"><span class="avatar">${initials(e.name)}</span><span><b>${esc(e.name)}</b>${sub ? `<small>${sub}</small>` : ''}</span></span>`;
const greet = () => { const h = new Date().getHours(); return h < 11 ? '早安' : h < 14 ? '午安' : h < 18 ? '午後好' : '晚安'; };
function head(title, desc, acts) {
  return `<div class="head"><div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ''}</div><div class="acts">${acts || ''}</div></div>`;
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2200);
}
function openModal(html, onMount) {
  $('#modalBody').innerHTML = html;
  $('#modal').classList.remove('hidden');
  onMount?.($('#modalBody'));
}
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
window.lucide?.createIcons();
$('#menuBtn').onclick = () => $('#nav').classList.toggle('open');

// ───────── 各頁 ─────────
const views = {};

views.home = () => {
  const all = payrollAll();
  const R = rules();
  const gross = all.reduce((s, x) => s + x.res.gross, 0);
  const sup = employerSupplement(all.map((x) => x.res), R);
  const ins = all.reduce((s, x) => s + x.res.employerCost.labor + x.res.employerCost.health + x.res.employerCost.pension, 0) + sup;
  const ot = all.reduce((s, x) => s + x.res.overtime.hours, 0);
  const pending = store.leaves.filter((l) => l.status === 'pending');
  const issues = complianceIssues();
  const errs = issues.filter((i) => i.level === 'error').length;
  const today = todayStr();
  const punched = store.punches.filter((p) => p.date === today);
  const max = Math.max(1, ...all.map((x) => x.res.employerCost.total));
  const [y, m] = state.month.split('-');
  const payday = store.company.payday || 5;
  return `
  <section class="hero">
    <div><h1>${esc(store.company.name)}，${greet()}</h1>
      <p>${+m} 月有 ${activeEmps().length} 位員工、${pending.length} 筆請假等你簽核。下次發薪日是 ${payday} 號，薪水我都先幫你算好了。</p>
      <div class="row"><a class="btn pri" href="#payroll">${ic('wallet')}看本月薪水</a><a class="btn" href="#schedule">${ic('calendar-days')}排下週的班</a></div></div>
    <div class="art">${artImg('hero_login')}</div>
  </section>
  ${head('本月概況', `法規版本 ${R.version}：基本工資 ${R.minWageMonthly.toLocaleString()}／時薪 ${R.minWageHourly}`, monthPicker())}
  <div class="grid">
    <div class="card stat"><div class="ico">${ic('wallet')}</div><span>本月應發薪資</span><b>${money(gross)}</b><em>${all.length} 人</em></div>
    <div class="card stat"><div class="ico n">${ic('shield-check')}</div><span>公司負擔勞健保勞退</span><b>${money(ins)}</b><em>含二代健保 ${money(sup)}</em></div>
    <div class="card stat"><div class="ico y">${ic('timer')}</div><span>本月加班時數</span><b>${ot.toFixed(1)} 小時</b><em>加班費每月 46 小時內免稅</em></div>
    <div class="card stat"><div class="ico ${errs ? '' : 'g'}">${ic(errs ? 'alert-triangle' : 'badge-check')}</div><span>勞檢合規</span><b style="color:${errs ? 'var(--err)' : 'var(--ok)'}">${errs ? errs + ' 項要處理' : '沒有問題'}</b><em><a href="#compliance">看報告</a></em></div>
  </div>
  <div class="grid-2">
    <div class="card"><h2>每位員工的人事成本</h2>
      <div class="bars">${all.map(({ emp, res }) => `<div class="bar"><span>${esc(emp.name)}</span><span class="tr"><i class="a" style="width:${(res.gross / max) * 100}%"></i><i class="b" style="width:${((res.employerCost.total - res.gross) / max) * 100}%"></i></span><span class="v">${money(res.employerCost.total)}</span></div>`).join('')}</div>
      <div class="legend"><span><i style="background:var(--navy)"></i>應發薪資</span><span><i style="background:var(--coral)"></i>公司負擔勞健保勞退</span></div></div>
    <div>
      <div class="card"><h2>待簽核請假</h2>${pending.length ? pending.map((l) => { const e = store.employees.find((x) => x.id === l.empId); return `<div class="list-item">${person(e, `${LEAVE_TYPES[l.type]?.name}・${l.date.slice(5)}・${l.hours} 小時`)}<span class="right"><button class="btn sm pri" data-ok="${l.id}">核准</button> <button class="btn sm" data-no="${l.id}">駁回</button></span></div>`; }).join('') : `<div class="empty">${artImg('empty_leave')}沒有待簽核的請假</div>`}</div>
      <div class="card"><h2>今天打卡 <span class="tag ${punched.length ? 'ok' : ''}">${punched.length}／${activeEmps().length}</span></h2>
        ${activeEmps().map((e) => { const p = punched.find((x) => x.empId === e.id); return `<div class="list-item">${person(e, esc(e.title))}<span class="right tag ${p?.in ? 'ok' : ''}">${p?.in ? (p.out ? `${p.in}–${p.out}` : `${p.in} 上班中`) : '未打卡'}</span></div>`; }).join('')}</div>
    </div>
  </div>
  <div class="card"><h2>三步驟開始用</h2><div class="steps">
    <a class="step" href="#settings"><span class="step-art">${artImg('onboarding_1')}</span><span class="n">1</span><span><b>設定店家</b><small>店名、班別、特休制度、職災費率</small></span></a>
    <a class="step" href="#employees"><span class="step-art">${artImg('onboarding_2')}</span><span class="n">2</span><span><b>新增員工</b><small>本薪、津貼、全勤、眷屬、勞退自提</small></span></a>
    <a class="step" href="#payroll"><span class="step-art">${artImg('onboarding_3')}</span><span class="n">3</span><span><b>月底一鍵算薪</b><small>加班費、勞健保自動算，寄出薪資單</small></span></a>
  </div></div>`;
};

// 員工
views.employees = () => `
  ${head(`員工`, `薪資結構、勞健保級距、勞退自提都在員工資料裡設定。`, `<button class="btn pri" id="addEmp">${ic('user-plus')}新增員工</button>`)}
  ${store.employees.length ? '' : `<div class="card empty">${artImg('empty_employees')}還沒有員工，按右上角新增第一位</div>`}<div class="card tbl-wrap"><table>
    <tr><th>員工</th><th>計薪</th><th class="num">本薪／時薪</th><th>到職日</th><th>特休餘額</th><th>勞保級距</th><th></th></tr>
    ${store.employees.map((e) => {
      const r = computePayroll(e, { days: [] }, rules());
      const bal = annualLeaveBalance(e.startDate, todayStr(), usedAnnual(e.id));
      const remain = bal.reduce((s, b) => s + b.remainingHours, 0);
      return `<tr style="${e.active === false ? 'opacity:.5' : ''}"><td>${person(e, esc(e.title) + (e.lang && e.lang !== 'zh' ? '・' + esc({ en: 'English', id: 'Indonesia', vi: 'Việt', th: 'ไทย' }[e.lang] || e.lang) : ''))}</td>
      <td>${{ monthly: '月薪', hourly: '時薪', daily: '日薪' }[e.payType]}</td>
      <td class="num">${e.payType === 'monthly' ? money(e.baseSalary) : e.payType === 'hourly' ? money(e.hourlyRate) + '/時' : money(e.dailyRate) + '/日'}</td>
      <td>${esc(e.startDate)}</td><td>${(remain / 8).toFixed(1)} 天</td><td>${r.insurance.labor.grade ? r.insurance.labor.grade.toLocaleString() : '未投保'}</td>
      <td><button class="btn sm" data-edit="${e.id}">編輯</button></td></tr>`;
    }).join('')}
  </table></div>`;
views.employees.bind = () => {
  $('#addEmp').onclick = () => editEmployee();
  document.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => editEmployee(store.employees.find((e) => e.id === b.dataset.edit))));
};
function usedAnnual(empId) {
  const out = {};
  for (const l of store.leaves.filter((x) => x.empId === empId && x.type === 'annual' && x.status !== 'rejected')) {
    const emp = store.employees.find((e) => e.id === empId);
    const g = anniversaryGrants(emp.startDate, l.date).filter((x) => x.expiresOn >= l.date).pop();
    if (g) out[g.grantedOn] = (out[g.grantedOn] || 0) + l.hours;
  }
  return out;
}
function editEmployee(emp) {
  const e = emp || { id: uid(), name: '', title: '', payType: 'monthly', baseSalary: rules().minWageMonthly, hourlyRate: rules().minWageHourly, dailyRate: 1600, startDate: todayStr(), allowances: [{ code: 'meal', name: '伙食津貼', amount: 3000 }], dependents: 0, pensionSelfRate: 0, residency: 'resident', lang: 'zh', active: true, expectedMonthlyHours: 80 };
  const allowRows = (list) => list.map((a, i) => `<tr><td><input data-a="${i}" data-k="name" value="${esc(a.name)}"></td><td><input data-a="${i}" data-k="amount" type="number" value="${a.amount}" style="width:100px"></td>
    <td><select data-a="${i}" data-k="code">${[['meal', '伙食(免稅3000)'], ['attendance', '全勤'], ['duty', '職務加給'], ['transport', '交通'], ['allowance', '其他']].map(([v, t]) => `<option value="${v}" ${a.code === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
    <td><button class="btn sm danger" data-del="${i}">刪</button></td></tr>`).join('');
  openModal(`
    <h2 style="margin-top:0">${emp ? '編輯員工' : '新增員工'}</h2>
    <div class="form-grid">
      <label class="f">姓名<input id="f_name" value="${esc(e.name)}"></label>
      <label class="f">職稱<input id="f_title" value="${esc(e.title)}"></label>
      <label class="f">到職日<input id="f_start" type="date" value="${e.startDate}"></label>
      <label class="f">離職日（選填）<input id="f_end" type="date" value="${e.endDate || ''}"></label>
      <label class="f">計薪方式<select id="f_pay"><option value="monthly">月薪</option><option value="hourly">時薪（兼職）</option><option value="daily">日薪</option></select></label>
      <label class="f">月薪本薪<input id="f_base" type="number" value="${e.baseSalary || ''}"></label>
      <label class="f">時薪<input id="f_hour" type="number" value="${e.hourlyRate || ''}"></label>
      <label class="f">日薪<input id="f_day" type="number" value="${e.dailyRate || ''}"></label>
      <label class="f">時薪人員每月預估工時（算投保級距）<input id="f_exp" type="number" value="${e.expectedMonthlyHours || ''}"></label>
      <label class="f">健保眷屬人數<input id="f_dep" type="number" min="0" value="${e.dependents || 0}"></label>
      <label class="f">勞退自提 %<select id="f_self">${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option value="${n / 100}" ${Math.round(e.pensionSelfRate * 100) === n ? 'selected' : ''}>${n}%</option>`).join('')}</select></label>
      <label class="f">稅務身分<select id="f_res"><option value="resident">居住者</option><option value="nonresident">非居住者（外籍未滿 183 天）</option></select></label>
      <label class="f">扣繳方式<select id="f_tax"><option value="table">依扣繳稅額表起扣點</option><option value="fixed5">固定 5%</option></select></label>
      <label class="f">員工端語言<select id="f_lang">${[['zh', '中文'], ['en', 'English'], ['id', 'Bahasa Indonesia'], ['vi', 'Tiếng Việt'], ['th', 'ไทย']].map(([v, t]) => `<option value="${v}" ${e.lang === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="f">勞保級距（留空自動）<input id="f_lg" type="number" value="${e.laborGradeOverride || ''}"></label>
      <label class="f">健保級距（留空自動）<input id="f_hg" type="number" value="${e.healthGradeOverride || ''}"></label>
    </div>
    <div class="row"><label><input type="checkbox" id="f_li" ${e.laborInsured !== false ? 'checked' : ''}> 投勞保</label>
      <label><input type="checkbox" id="f_ei" ${e.employmentInsured !== false ? 'checked' : ''}> 含就保</label>
      <label><input type="checkbox" id="f_hi" ${e.healthInsured !== false ? 'checked' : ''}> 在本公司投健保</label>
      <label><input type="checkbox" id="f_active" ${e.active !== false ? 'checked' : ''}> 在職</label></div>
    <h2>薪資結構：津貼與獎金</h2>
    <table id="allowTbl"><tr><th>項目</th><th>金額</th><th>類別</th><th></th></tr>${allowRows(e.allowances)}</table>
    <button class="btn sm" id="addAllow">＋ 加一項</button>
    <p class="note">全勤獎金：事假、曠職依比例扣；病假一年 10 日內、生理假、家庭照顧假不扣。伙食津貼每月 3,000 元內免稅。</p>
    ${isCloud() && emp ? `<div class="line-bind">${ic('message-circle')}<span>${e.lineBound ? '已綁定 LINE，員工可以用 LINE 打卡' : '還沒綁定 LINE'}</span><button class="btn sm" id="invite">${e.lineBound ? '重新綁定' : '產生綁定碼'}</button></div>` : ''}
    <div class="row" style="margin-top:14px">${emp ? '<button class="btn danger" id="delEmp">刪除</button>' : ''}<span class="right"></span><button class="btn" id="cancel">取消</button><button class="btn pri" id="saveEmp">儲存</button></div>`,
  (root) => {
    $('#f_pay', root).value = e.payType;
    $('#f_res', root).value = e.residency || 'resident';
    $('#f_tax', root).value = e.taxMethod || 'table';
    const allow = e.allowances.map((a) => ({ ...a }));
    const redraw = () => {
      $('#allowTbl', root).innerHTML = '<tr><th>項目</th><th>金額</th><th>類別</th><th></th></tr>' + allowRows(allow);
      root.querySelectorAll('[data-a]').forEach((inp) => (inp.onchange = () => { const a = allow[inp.dataset.a]; a[inp.dataset.k] = inp.dataset.k === 'amount' ? +inp.value : inp.value; if (inp.dataset.k === 'code') a.regular = inp.value !== 'attendance'; }));
      root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { allow.splice(+b.dataset.del, 1); redraw(); }));
    };
    redraw();
    $('#addAllow', root).onclick = () => { allow.push({ code: 'allowance', name: '新項目', amount: 0 }); redraw(); };
    $('#cancel', root).onclick = closeModal;
    if ($('#invite', root)) $('#invite', root).onclick = async () => {
      try {
        const code = await cloud.createInvite(e.id);
        const link = CLOUD.liffId ? `https://liff.line.me/${CLOUD.liffId}?code=${code}` : '';
        $('.line-bind', root).innerHTML = `<div><b>綁定碼：<span class="code">${code}</span></b>（7 天內有效）<br><small>請 ${esc(e.name)} 用手機 LINE 打開下面連結，或在打卡頁輸入綁定碼。</small>${link ? `<div class="copy"><input readonly value="${link}"><button class="btn sm" id="cp">複製連結</button></div>` : ''}</div>`;
        $('#cp', root)?.addEventListener('click', () => { navigator.clipboard?.writeText(link); toast('已複製'); });
      } catch (x) { toast(cloud.zhError(x)); }
    };
    if (emp) $('#delEmp', root).onclick = () => { if (ask(`刪除 ${e.name}？`)) { store.employees = store.employees.filter((x) => x.id !== e.id); save(); closeModal(); render(); } };
    $('#saveEmp', root).onclick = () => {
      const v = (id) => $(id, root).value;
      const n = (id) => (v(id) === '' ? undefined : +v(id));
      Object.assign(e, {
        name: v('#f_name').trim() || '未命名', title: v('#f_title'), startDate: v('#f_start'), endDate: v('#f_end') || undefined,
        payType: v('#f_pay'), baseSalary: n('#f_base') || 0, hourlyRate: n('#f_hour') || 0, dailyRate: n('#f_day') || 0, expectedMonthlyHours: n('#f_exp') || 0,
        dependents: n('#f_dep') || 0, pensionSelfRate: +v('#f_self'), residency: v('#f_res'), taxMethod: v('#f_tax'), lang: v('#f_lang'),
        laborGradeOverride: n('#f_lg'), healthGradeOverride: n('#f_hg'),
        laborInsured: $('#f_li', root).checked, employmentInsured: $('#f_ei', root).checked, healthInsured: $('#f_hi', root).checked, active: $('#f_active', root).checked,
        allowances: allow.filter((a) => a.name).map((a) => ({ ...a, regular: a.code !== 'attendance' })),
      });
      if (!emp) store.employees.push(e);
      save(); closeModal(); render(); toast('已儲存');
    };
  });
}

// 排班
views.schedule = () => {
  const days = daysIn(state.month);
  const shifts = store.company.shifts;
  return `
  ${head(`排班`, `點格子換班別；紅框代表違反勞基法（七休一、12 小時、輪班間隔 11 小時、例假出勤）。國定假日自動標示。`, `${monthPicker()}`)}
  <div class="row no-print" style="margin-bottom:10px">${shifts.map((s) => `<span class="tag ok">${esc(s.name)} ${s.start}–${s.end}</span>`).join('')}<span class="tag">休息日</span><span class="tag" style="background:#ece9f7">例假</span><span class="tag warn">國定假日</span>
  <button class="btn sm right" id="copyWeek">把第一週複製到整個月</button></div>
  <div class="card tbl-wrap"><table class="sched">
    <tr><th></th>${days.map((d) => `<th style="text-align:center;${[0, 6].includes(wd(d)) ? 'color:var(--err)' : ''}">${+d.slice(8)}<br>${WD[wd(d)]}${NATIONAL_HOLIDAYS[d] ? '<br><span style="font-size:10px">' + esc(NATIONAL_HOLIDAYS[d]) + '</span>' : ''}</th>`).join('')}</tr>
    ${activeEmps().map((e) => {
      const list = days.map((d) => shiftDetail(e.id, d));
      const bad = new Set(checkSchedule(list, { monthlyOvertimeCap: rules().monthlyOvertimeCap }).filter((i) => i.level === 'error').map((i) => i.date));
      return `<tr><td class="name">${esc(e.name)}</td>${list.map((s) => `<td><div class="cell ${s.start ? (s.type === 'work' ? 'work' : s.type) : s.type} ${bad.has(s.date) ? 'bad' : ''}" data-emp="${e.id}" data-date="${s.date}">${s.start ? esc(s.name) + '<br>' + s.start : TYPE_NAME[s.type]}</div></td>`).join('')}</tr>`;
    }).join('')}
  </table></div>`;
};
views.schedule.bind = () => {
  document.querySelectorAll('.cell').forEach((c) => (c.onclick = () => {
    const { emp, date } = c.dataset;
    const opts = [...store.company.shifts.map((s) => ({ v: 'shift:' + s.id, t: `${s.name} ${s.start}–${s.end}` })), { v: 'rest', t: '休息日' }, { v: 'regular', t: '例假' }, { v: 'holiday', t: '國定假日／補休' }, { v: 'holidayWork', t: '國定假日出勤（' + store.company.shifts[0].name + '）' }, { v: 'restWork', t: '休息日出勤（' + store.company.shifts[0].name + '）' }, { v: 'clear', t: '恢復預設' }];
    openModal(`<h2 style="margin-top:0">${esc(store.employees.find((x) => x.id === emp).name)}・${date}（${WD[wd(date)]}）</h2>${opts.map((o) => `<button class="btn" style="margin:4px" data-v="${o.v}">${o.t}</button>`).join('')}`, (root) => {
      root.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => {
        const v = b.dataset.v;
        store.schedule[emp] ||= {};
        const first = store.company.shifts[0].id;
        if (v === 'clear') delete store.schedule[emp][date];
        else if (v.startsWith('shift:')) store.schedule[emp][date] = { shiftId: v.slice(6), type: 'work' };
        else if (v === 'holidayWork') store.schedule[emp][date] = { shiftId: first, type: 'holiday' };
        else if (v === 'restWork') store.schedule[emp][date] = { shiftId: first, type: 'rest' };
        else store.schedule[emp][date] = { shiftId: null, type: v };
        save(); closeModal(); render();
      }));
    });
  }));
  $('#copyWeek').onclick = () => {
    const days = daysIn(state.month);
    for (const e of activeEmps()) {
      const src = store.schedule[e.id] || {};
      for (let i = 7; i < days.length; i++) {
        const s = src[days[i % 7]];
        if (s && !NATIONAL_HOLIDAYS[days[i]]) { store.schedule[e.id] ||= {}; store.schedule[e.id][days[i]] = { ...s }; }
      }
    }
    save(); render(); toast('已複製');
  };
};

// 出勤
views.attendance = () => {
  const days = daysIn(state.month);
  const emp = store.employees.find((e) => e.id === state.attEmp) || activeEmps()[0];
  if (!emp) return '<h1>出勤打卡</h1><p>請先新增員工。</p>';
  state.attEmp = emp.id;
  const recs = store.punches.filter((p) => p.empId === emp.id && p.date.startsWith(state.month));
  const issues = checkAttendance(recs, days.map((d) => shiftDetail(emp.id, d)));
  return `
  ${head(`出勤打卡`, `出勤紀錄逐日記到分鐘、保存 5 年（勞基法 30 條）。可手動補登，補登會留紀錄。`, `${monthPicker()}`)}
  <div class="row no-print"><select id="attEmp">${activeEmps().map((e) => `<option value="${e.id}" ${e.id === emp.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
  <button class="btn right" id="exportAtt">匯出 CSV（勞檢用）</button><button class="btn" onclick="print()">列印</button></div>
  <div class="card tbl-wrap" style="margin-top:10px"><table>
    <tr><th>日期</th><th>班表</th><th>上班</th><th>下班</th><th class="num">工時</th><th>方式</th><th>狀態</th><th class="no-print"></th></tr>
    ${days.map((d) => {
      const sd = shiftDetail(emp.id, d);
      const p = store.punches.find((x) => x.empId === emp.id && x.date === d);
      const iss = issues.filter((i) => i.date === d);
      const m = workedMinutes(emp.id, d);
      return `<tr><td>${d.slice(5)}（${WD[wd(d)]}）${sd.holiday ? ' <span class="tag warn">' + esc(sd.holiday) + '</span>' : ''}</td>
      <td>${sd.start ? `${esc(sd.name)} ${sd.start}–${sd.end}` : TYPE_NAME[sd.type]}</td><td>${p?.in || ''}</td><td>${p?.out || ''}</td><td class="num">${m ? (m / 60).toFixed(2) : ''}</td>
      <td>${p ? esc(p.method || '') + (p.edited ? ' <span class="tag warn">補登</span>' : '') : ''}</td>
      <td>${iss.map((i) => `<span class="tag ${i.level === 'warn' ? 'warn' : ''}">${esc(i.msg)}</span>`).join(' ')}</td>
      <td class="no-print"><button class="btn sm" data-fix="${d}">補登</button></td></tr>`;
    }).join('')}
  </table></div>`;
};
views.attendance.bind = () => {
  $('#attEmp').onchange = (ev) => { state.attEmp = ev.target.value; render(); };
  document.querySelectorAll('[data-fix]').forEach((b) => (b.onclick = () => {
    const d = b.dataset.fix;
    const p = store.punches.find((x) => x.empId === state.attEmp && x.date === d) || {};
    openModal(`<h2 style="margin-top:0">補登 ${d}</h2><div class="form-grid"><label class="f">上班<input type="time" id="pi" value="${p.in || ''}"></label><label class="f">下班<input type="time" id="po" value="${p.out || ''}"></label></div>
      <label class="f">補登原因<input id="pr" placeholder="例如：忘記打卡"></label><div class="row"><button class="btn danger" id="pd">刪除紀錄</button><span class="right"></span><button class="btn pri" id="ps">儲存</button></div>`, (root) => {
      $('#ps', root).onclick = () => {
        store.punches = store.punches.filter((x) => !(x.empId === state.attEmp && x.date === d));
        store.punches.push({ empId: state.attEmp, date: d, in: $('#pi', root).value, out: $('#po', root).value, method: '主管補登', edited: true, reason: $('#pr', root).value, editedAt: new Date().toISOString() });
        save(); closeModal(); render();
      };
      $('#pd', root).onclick = () => { store.punches = store.punches.filter((x) => !(x.empId === state.attEmp && x.date === d)); save(); closeModal(); render(); };
    });
  }));
  $('#exportAtt').onclick = () => {
    const rows = [['員工', '日期', '班表', '上班', '下班', '工時(小時)', '方式', '補登原因']];
    for (const e of activeEmps()) for (const d of daysIn(state.month)) {
      const p = store.punches.find((x) => x.empId === e.id && x.date === d);
      const sd = shiftDetail(e.id, d);
      rows.push([e.name, d, sd.start ? `${sd.start}-${sd.end}` : TYPE_NAME[sd.type], p?.in || '', p?.out || '', (workedMinutes(e.id, d) / 60).toFixed(2), p?.method || '', p?.reason || '']);
    }
    download(`出勤紀錄_${state.month}.csv`, rows);
  };
};
function download(name, rows) {
  const csv = '﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name;
  a.click();
}

// 請假
function leaveTable(list) {
  return `<div class="tbl-wrap"><table><tr><th>員工</th><th>假別</th><th>日期</th><th class="num">時數</th><th>原因</th><th>狀態</th><th></th></tr>
  ${list.map((l) => `<tr><td>${esc(store.employees.find((e) => e.id === l.empId)?.name)}</td><td>${LEAVE_TYPES[l.type]?.name}</td><td>${l.date}</td><td class="num">${l.hours}</td><td>${esc(l.reason || '')}</td>
  <td><span class="tag ${l.status === 'approved' ? 'ok' : l.status === 'pending' ? 'warn' : 'err'}">${{ approved: '已核准', pending: '待簽核', rejected: '已駁回' }[l.status]}</span></td>
  <td>${l.status === 'pending' ? `<button class="btn sm pri" data-ok="${l.id}">核准</button> <button class="btn sm" data-no="${l.id}">駁回</button>` : ''}</td></tr>`).join('')}</table></div>`;
}
function bindLeaveButtons() {
  document.querySelectorAll('[data-ok]').forEach((b) => (b.onclick = () => { store.leaves.find((l) => l.id === b.dataset.ok).status = 'approved'; save(); render(); toast('已核准，已通知員工'); }));
  document.querySelectorAll('[data-no]').forEach((b) => (b.onclick = () => { store.leaves.find((l) => l.id === b.dataset.no).status = 'rejected'; save(); render(); }));
}
views.leave = () => {
  const list = store.leaves.filter((l) => l.date.startsWith(state.month)).sort((a, b) => a.date.localeCompare(b.date));
  const today = todayStr();
  return `
  ${head(`請假`, `員工在 LINE 送出請假，主管這裡簽核。特休依年資自動發放（週年制）。`, `${monthPicker()}<button class="btn pri" id="addLeave">＋ 代請假</button>`)}
  <div class="card">${list.length ? leaveTable(list) : `<div class="empty">${artImg('empty_leave')}本月沒有人請假</div>`}</div>
  <h2>特休餘額</h2>
  <div class="card tbl-wrap"><table><tr><th>員工</th><th>到職日</th><th>本期取得</th><th>到期日</th><th class="num">已休（時）</th><th class="num">剩餘（天）</th></tr>
  ${activeEmps().map((e) => {
    const b = annualLeaveBalance(e.startDate, today, usedAnnual(e.id))[0];
    return `<tr><td>${esc(e.name)}</td><td>${e.startDate}</td><td>${b ? b.days + ' 天（' + b.grantedOn + '）' : '未滿 6 個月'}</td><td>${b?.expiresOn || ''}</td><td class="num">${b?.usedHours || 0}</td><td class="num">${b ? (b.remainingHours / 8).toFixed(1) : 0}</td></tr>`;
  }).join('')}</table>
  <p class="note">特休到期未休完要折現發給（勞基法 38 條），可到「算薪水」加入折現。</p></div>
  <h2>假別規則</h2><div class="card"><table><tr><th>假別</th><th>給薪</th><th>上限與說明</th></tr>
  ${Object.entries(LEAVE_TYPES).map(([k, t]) => `<tr><td>${t.name}</td><td>${t.paid === 1 ? '全薪' : t.paid === 0.5 ? '半薪' : '不給薪'}</td><td>${LEAVE_LIMITS[k]?.note || ''}</td></tr>`).join('')}</table></div>`;
};
views.leave.bind = () => {
  bindLeaveButtons();
  $('#addLeave').onclick = () => openModal(`<h2 style="margin-top:0">代請假</h2><div class="form-grid">
    <label class="f">員工<select id="le">${activeEmps().map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></label>
    <label class="f">假別<select id="lt">${Object.entries(LEAVE_TYPES).map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('')}</select></label>
    <label class="f">日期<input type="date" id="ld" value="${state.month}-01"></label><label class="f">時數<input type="number" id="lh" value="8" step="0.5"></label></div>
    <label class="f">原因<input id="lr"></label><button class="btn pri" id="ls">送出並核准</button>`, (root) => {
    $('#ls', root).onclick = () => { store.leaves.push({ id: uid(), empId: $('#le', root).value, type: $('#lt', root).value, date: $('#ld', root).value, hours: +$('#lh', root).value, reason: $('#lr', root).value, status: 'approved' }); save(); closeModal(); render(); };
  });
};

// 算薪水
views.payroll = () => {
  const all = payrollAll();
  const sup = employerSupplement(all.map((x) => x.res), rules());
  const sum = (f) => all.reduce((s, x) => s + f(x.res), 0);
  if (!all.length) return `${head('算薪水', '依打卡、排班、請假自動算出加班費、扣薪、勞健保、勞退、扣繳。', monthPicker())}<div class="card empty">${artImg('empty_payroll')}還沒有員工可以算薪，先到「員工」新增</div>`;
  if (state.payEmp) return payslipView(all.find((x) => x.emp.id === state.payEmp));
  const closed = store.closedMonths?.includes(state.month);
  return `
  ${head(`算薪水`, `依打卡、排班、請假自動算出加班費、扣薪、勞健保、勞退、扣繳。點姓名看薪資單。`, `${monthPicker()}`)}
  <div class="row no-print" style="margin-bottom:10px"><button class="btn" id="addBonus">＋ 獎金</button><button class="btn" id="addDed">＋ 扣款</button><button class="btn" id="addCash">＋ 特休折現</button>
    <span class="right"></span><button class="btn" id="exportPay">匯出薪資表 CSV</button><button class="btn" id="exportBank">轉帳檔 CSV</button>
    <button class="btn pri" id="closeMonth">${closed ? (isCloud() ? '已結算 ✓（按此重新開啟）' : '已結算 ✓') : '結算並寄出薪資單'}</button></div>
  <div class="card tbl-wrap"><table>
    <tr><th>員工</th><th class="num">應發</th><th class="num">加班時數</th><th class="num">勞保</th><th class="num">健保</th><th class="num">勞退自提</th><th class="num">扣繳</th><th class="num">其他扣款</th><th class="num">實發</th><th class="num">公司成本</th><th>提醒</th></tr>
    ${all.map(({ emp, res }) => {
      const d = (code) => res.deductions.filter((x) => (Array.isArray(code) ? code.includes(x.code) : x.code === code)).reduce((s, x) => s + x.amount, 0);
      return `<tr><td><a class="plain" href="#payroll" data-slip="${emp.id}">${person(emp, esc(emp.title))}</a></td><td class="num">${money(res.gross)}</td><td class="num">${res.overtime.hours || ''}</td>
      <td class="num">${d('labor')}</td><td class="num">${d('health')}</td><td class="num">${d('pensionSelf')}</td><td class="num">${d('tax')}</td><td class="num">${d(['leave', 'supplement', 'other', 'fixed'])}</td>
      <td class="num"><b>${money(res.net)}</b></td><td class="num">${money(res.employerCost.total)}</td><td>${res.warnings.map((w) => `<span class="tag warn">${esc(w)}</span>`).join(' ')}</td></tr>`;
    }).join('')}
    <tr class="total"><td>合計</td><td class="num">${money(sum((r) => r.gross))}</td><td></td><td></td><td></td><td></td><td></td><td></td><td class="num">${money(sum((r) => r.net))}</td><td class="num">${money(sum((r) => r.employerCost.total) + sup)}</td><td></td></tr>
  </table>
  <p class="note">公司成本含雇主負擔勞保（含職災、墊償）、健保、勞退 6%；另加雇主二代健保補充保費 ${money(sup)}。</p></div>`;
};
views.payroll.bind = () => {
  if (state.payEmp) return bindPayslip();
  document.querySelectorAll('[data-slip]').forEach((a) => (a.onclick = (ev) => { ev.preventDefault(); state.payEmp = a.dataset.slip; render(); }));
  const pick = (title, extra, onSave) => openModal(`<h2 style="margin-top:0">${title}</h2><div class="form-grid"><label class="f">員工<select id="be">${activeEmps().map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></label>${extra}</div><button class="btn pri" id="bs">加入</button>`, (root) => {
    $('#bs', root).onclick = () => { onSave(root, $('#be', root).value); save(); closeModal(); render(); };
  });
  $('#addBonus').onclick = () => pick('加獎金', '<label class="f">名稱<input id="bn" value="績效獎金"></label><label class="f">金額<input id="ba" type="number"></label>', (root, empId) => store.bonuses.push({ empId, month: state.month, name: $('#bn', root).value, amount: +$('#ba', root).value || 0 }));
  $('#addDed').onclick = () => pick('加扣款', '<label class="f">名稱<input id="bn" value="借支"></label><label class="f">金額<input id="ba" type="number"></label>', (root, empId) => store.deductions.push({ empId, month: state.month, name: $('#bn', root).value, amount: +$('#ba', root).value || 0 }));
  $('#addCash').onclick = () => pick('特休未休折現', '<label class="f">天數<input id="ba" type="number" step="0.5"></label>', (root, empId) => { store.cashouts = store.cashouts.filter((c) => !(c.empId === empId && c.month === state.month)); store.cashouts.push({ empId, month: state.month, days: +$('#ba', root).value || 0 }); });
  $('#exportPay').onclick = () => {
    const all = payrollAll();
    const rows = [['員工', '項目類型', '項目', '金額']];
    for (const { emp, res } of all) {
      res.earnings.forEach((e) => rows.push([emp.name, '應發', e.name, e.amount]));
      res.deductions.forEach((d) => rows.push([emp.name, '應扣', d.name, d.amount]));
      rows.push([emp.name, '實發', '', res.net]);
    }
    download(`薪資表_${state.month}.csv`, rows);
  };
  $('#exportBank').onclick = () => download(`薪轉_${state.month}.csv`, [['姓名', '銀行代碼', '帳號', '金額'], ...payrollAll().map(({ emp, res }) => [emp.name, emp.bankCode || '', emp.bankAccount || '', res.net])]);
  $('#closeMonth').onclick = async () => {
    if (isCloud()) {
      const closed = store.closedMonths?.includes(state.month);
      if (closed) { if (!ask(`重新開啟 ${state.month}？開啟後可以修改出勤與獎金，改完要再結算一次。`)) return; try { await cloud.reopenMonth(state.month); store.closedMonths = store.closedMonths.filter((m) => m !== state.month); render(); toast('已重新開啟'); } catch (x) { toast(cloud.zhError(x)); } return; }
      if (!ask(`結算 ${state.month} 薪資？結算後出勤、請假、獎金會鎖住，員工可在 LINE 看到薪資單。`)) return;
      const all = payrollAll();
      const slips = all.map(({ emp, res }) => ({ employeeId: emp.id, net: res.net, data: { ...res, name: emp.name, title: emp.title || '', lang: emp.lang || 'zh', company: store.company.name, month: state.month } }));
      const totals = { gross: all.reduce((s, x) => s + x.res.gross, 0), net: all.reduce((s, x) => s + x.res.net, 0), employerCost: all.reduce((s, x) => s + (x.res.employerCost?.total || 0), 0), people: all.length };
      try { await cloud.closeMonth(state.month, totals, slips); (store.closedMonths ||= []).push(state.month); render(); toast('已結算，員工可在 LINE 看到薪資單'); } catch (x) { toast('結算失敗：' + cloud.zhError(x)); }
      return;
    }
    store.closedMonths ||= []; if (!store.closedMonths.includes(state.month)) store.closedMonths.push(state.month); save(); render(); toast('已結算，薪資單已用 LINE／Email 寄出（試用版為模擬）');
  };
};
function payslipView({ emp, res }) {
  const L = { zh: ['薪資單', '應發', '應扣', '實發金額', '加班明細', '公司負擔（不從薪水扣）'], en: ['Payslip', 'Earnings', 'Deductions', 'Net pay', 'Overtime', 'Employer contributions'], id: ['Slip Gaji', 'Pendapatan', 'Potongan', 'Gaji bersih', 'Lembur', 'Ditanggung perusahaan'], vi: ['Phiếu lương', 'Thu nhập', 'Khấu trừ', 'Thực lĩnh', 'Tăng ca', 'Công ty chi trả'], th: ['สลิปเงินเดือน', 'รายได้', 'รายการหัก', 'รับสุทธิ', 'ล่วงเวลา', 'นายจ้างจ่าย'] }[state.slipLang || emp.lang || 'zh'];
  return `<div class="row no-print"><button class="btn" id="back">← 回薪資表</button><span class="right"></span>
    <select id="slipLang">${[['zh', '中文'], ['en', 'English'], ['id', 'Indonesia'], ['vi', 'Việt'], ['th', 'ไทย']].map(([v, t]) => `<option value="${v}" ${(state.slipLang || emp.lang || 'zh') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <button class="btn pri" onclick="print()">列印／存 PDF</button></div>
  <div class="payslip" style="margin-top:14px">
    <div class="ph" style="background-image:url('${ART('payslip_header')}')"><div><small>${esc(store.company.name)}</small><h3>${L[0]}・${state.month}</h3></div><div style="text-align:right"><b>${esc(emp.name)}</b><br><small>${esc(emp.title || '')}・時薪基準 ${res.hourlyRate}</small></div></div>
    <div class="pb">
    <div class="cols"><div><b>${L[1]}</b><table>${res.earnings.map((e) => `<tr><td>${esc(e.name)}${e.taxable ? '' : ' <span class="tag">免稅</span>'}</td><td class="num">${e.amount.toLocaleString()}</td></tr>`).join('')}<tr><td><b>合計</b></td><td class="num"><b>${res.gross.toLocaleString()}</b></td></tr></table></div>
    <div><b>${L[2]}</b><table>${res.deductions.map((d) => `<tr><td>${esc(d.name)}</td><td class="num">${d.amount.toLocaleString()}</td></tr>`).join('') || '<tr><td>—</td><td></td></tr>'}<tr><td><b>合計</b></td><td class="num"><b>${res.totalDeduction.toLocaleString()}</b></td></tr></table></div></div>
    <div class="net"><span>${L[3]}</span><b>${money(res.net)}</b></div>
    ${res.overtime.items.length ? `<h4>${L[4]}</h4><table>${res.overtime.items.map((i) => `<tr><td>${i.date.slice(5)}</td><td>${esc(i.label)}</td><td class="num">${+i.hours.toFixed(2)} 小時 × ${multLabel(i.mult)}</td><td class="num">${Math.round(i.pay)}</td></tr>`).join('')}</table>` : ''}
    <h4>${L[5]}</h4><table><tr><td>勞保（含就保、職災、墊償）</td><td class="num">${res.employerCost.labor.toLocaleString()}</td></tr><tr><td>健保</td><td class="num">${res.employerCost.health.toLocaleString()}</td></tr><tr><td>勞退 6%（級距 ${res.insurance.pension.grade.toLocaleString()}）</td><td class="num">${res.employerCost.pension.toLocaleString()}</td></tr></table>
    <p class="note">本薪資單依勞基法第 23 條提供計算明細；如有疑問請於 7 日內向公司提出。</p>
  </div></div>`;
}
function bindPayslip() {
  $('#back').onclick = () => { state.payEmp = null; render(); };
  $('#slipLang').onchange = (e) => { state.slipLang = e.target.value; render(); };
}

// 勞健保
views.insurance = () => {
  const R = rules();
  const all = payrollAll();
  return `${head(`勞健保・勞退`, `級距依薪資自動對應 ${R.version} 年度分級表；調薪或到離職會提醒你加保、退保、調整級距。`, `${monthPicker()}`)}
  <div class="card tbl-wrap"><table><tr><th>員工</th><th class="num">投保薪資</th><th class="num">勞保級距</th><th class="num">勞保 自付/公司</th><th class="num">健保級距</th><th class="num">健保 自付/公司</th><th class="num">勞退級距</th><th class="num">勞退 公司/自提</th><th>提醒</th></tr>
  ${all.map(({ emp, res }) => {
    const i = res.insurance;
    const today = todayStr();
    const tips = [];
    if (emp.startDate >= `${state.month}-01` && emp.startDate <= `${state.month}-31`) tips.push('本月到職：到職當天要加保勞保、健保、提繳勞退');
    if (emp.endDate?.startsWith(state.month)) tips.push('本月離職：離職當天要退保');
    if (emp.laborGradeOverride && emp.laborGradeOverride < i.labor.grade) tips.push('級距低於實際薪資（高薪低報會被罰）');
    return `<tr><td>${esc(emp.name)}</td><td class="num">${Math.round(insurableWage(emp, R)).toLocaleString()}</td>
    <td class="num">${i.labor.grade.toLocaleString()}</td><td class="num">${i.labor.employee} / ${i.labor.employer}</td>
    <td class="num">${i.health.grade.toLocaleString()}</td><td class="num">${i.health.employee} / ${i.health.employer}</td>
    <td class="num">${i.pension.grade.toLocaleString()}</td><td class="num">${i.pension.employer} / ${i.pension.employee}</td><td>${tips.map((t) => `<span class="tag warn">${t}</span>`).join(' ')}</td></tr>`;
  }).join('')}</table></div>
  <div class="card"><b>本年度費率</b><ul class="note">
    <li>勞保普通事故 ${(R.laborInsurance.rate * 100).toFixed(1)}%＋就保 ${(R.laborInsurance.employmentRate * 100).toFixed(1)}%，員工 20%、公司 70%；職災 ${(R.laborInsurance.occupationalRate * 100).toFixed(2)}%（依行業別，可在設定改）</li>
    <li>健保 ${(R.healthInsurance.rate * 100).toFixed(2)}%，員工 30%×（本人＋眷屬最多 3 口），公司 60%×（1＋平均眷口 ${R.healthInsurance.avgDependents}）</li>
    <li>勞退雇主 6%，員工可自提 0–6%（可從當年薪資所得減除）</li>
    <li>二代健保補充保費 ${(R.healthInsurance.supplementRate * 100).toFixed(2)}%：年度獎金超過投保金額 4 倍、兼職薪資達基本工資</li></ul>
  <p class="note">申報檔（勞保局 e 化、健保署多憑證網路承保）於下一版提供。</p></div>`;
};

// 合規
function complianceIssues() {
  const out = [];
  for (const e of activeEmps()) {
    const days = daysIn(state.month);
    const shifts = days.map((d) => shiftDetail(e.id, d));
    for (const i of checkSchedule(shifts, { monthlyOvertimeCap: rules().monthlyOvertimeCap })) out.push({ ...i, emp: e.name });
    const r = computePayroll(e, monthInput(e), rules());
    for (const w of r.warnings) out.push({ level: w.includes('基本工資') || w.includes('超過上限') ? 'error' : 'warn', emp: e.name, date: state.month, msg: w });
    const recs = store.punches.filter((p) => p.empId === e.id && p.date.startsWith(state.month));
    for (const i of checkAttendance(recs, shifts).filter((x) => x.code === 'missing-punch')) out.push({ ...i, emp: e.name });
    // 打卡工時超過 12 小時
    for (const d of days) { const m = workedMinutes(e.id, d); if (m > 720) out.push({ level: 'error', emp: e.name, date: d, msg: `實際工時 ${(m / 60).toFixed(1)} 小時，超過 12 小時` }); }
  }
  return out;
}
views.compliance = () => {
  const issues = complianceIssues();
  const by = { error: issues.filter((i) => i.level === 'error'), warn: issues.filter((i) => i.level === 'warn'), info: issues.filter((i) => i.level === 'info') };
  return `${head(`勞檢合規報告`, `勞動檢查最常抓：出勤紀錄不全、加班超時、七休一、加班費算錯、低於基本工資、特休未休沒折現。這裡每月自動幫你檢查。`, `${monthPicker()}<button class="btn" onclick="print()">列印報告</button>`)}
  <div class="grid"><div class="card stat"><span>要處理</span><b style="color:var(--err)">${by.error.length}</b></div><div class="card stat"><span>提醒</span><b style="color:var(--warn)">${by.warn.length}</b></div></div>
  <div class="card">${issues.length ? [...by.error, ...by.warn].map((i) => `<div class="issue ${i.level}">${ic(i.level === 'error' ? 'alert-octagon' : 'alert-triangle')}<span><b>${esc(i.emp)}</b>・${i.date}：${esc(i.msg)}</span></div>`).join('') : `<div class="empty">${artImg('empty_compliance')}本月沒有發現問題</div>`}</div>
  <div class="card"><b>檢查項目</b><ul class="note"><li>每 7 日至少 1 日例假、1 日休息日</li><li>每日工時含加班不超過 12 小時；連續 4 小時要休息 30 分鐘</li><li>輪班間隔至少 11 小時</li><li>每月加班不超過 ${rules().monthlyOvertimeCap} 小時</li><li>月薪、時薪不低於基本工資</li><li>出勤紀錄逐日到分鐘、無缺卡</li></ul></div>`;
};

// 員工端打卡（模擬 LINE LIFF）
const PT = {
  zh: { hi: '你好', in: '上班打卡', out: '下班打卡', done: '今天已完成打卡', loc: '定位：在店內範圍 ✓', leave: '我要請假', slip: '我的薪資單', bal: '特休剩餘' },
  en: { hi: 'Hi', in: 'Clock in', out: 'Clock out', done: 'Done for today', loc: 'Location: at work ✓', leave: 'Request leave', slip: 'My payslip', bal: 'Annual leave left' },
  id: { hi: 'Halo', in: 'Absen masuk', out: 'Absen pulang', done: 'Absen hari ini selesai', loc: 'Lokasi: di tempat kerja ✓', leave: 'Ajukan cuti', slip: 'Slip gaji saya', bal: 'Sisa cuti tahunan' },
  vi: { hi: 'Xin chào', in: 'Chấm công vào', out: 'Chấm công ra', done: 'Đã chấm công hôm nay', loc: 'Vị trí: tại nơi làm việc ✓', leave: 'Xin nghỉ phép', slip: 'Phiếu lương của tôi', bal: 'Phép năm còn lại' },
  th: { hi: 'สวัสดี', in: 'ลงเวลาเข้างาน', out: 'ลงเวลาออกงาน', done: 'ลงเวลาวันนี้ครบแล้ว', loc: 'ตำแหน่ง: อยู่ที่ทำงาน ✓', leave: 'ขอลา', slip: 'สลิปเงินเดือน', bal: 'วันลาพักร้อนคงเหลือ' },
};
views.punch = () => {
  const emp = store.employees.find((e) => e.id === state.punchEmp) || activeEmps()[0];
  if (!emp) return '<p>請先新增員工。</p>';
  state.punchEmp = emp.id;
  const t = PT[emp.lang] || PT.zh;
  const today = todayStr();
  const p = store.punches.find((x) => x.empId === emp.id && x.date === today);
  const now = new Date().toTimeString().slice(0, 5);
  const bal = annualLeaveBalance(emp.startDate, today, usedAnnual(emp.id)).reduce((s, b) => s + b.remainingHours, 0);
  return `${head('員工打卡（LINE 畫面預覽）', '正式版員工從公司 LINE 官方帳號點選單就會打開這頁，不用裝 App；自動用員工設定的語言。', '')}
  <div class="row no-print" style="margin-bottom:12px">以誰的身分試：<select id="pe">${activeEmps().map((e) => `<option value="${e.id}" ${e.id === emp.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>
  <div class="phone"><div class="lbar">${esc(store.company.name)}</div><div class="body">
    <div style="text-align:left">${t.hi}，${esc(emp.name)}</div>
    <div class="clock" id="clk">${now}</div><div class="note">${today}・${t.loc}</div>
    ${!p?.in ? `<button class="punch" id="doPunch">${t.in}</button>` : !p?.out ? `<button class="punch out" id="doPunch">${t.out}</button><div class="note">${t.in} ${p.in}</div>` : `<div class="punch-ok">${artImg('punch_success')}<p><b>${t.done}</b><br>${p.in} – ${p.out}</p></div>`}
    <div class="row" style="justify-content:center"><button class="btn" id="pLeave">${t.leave}</button><button class="btn" id="pSlip">${t.slip}</button></div>
    <p class="note">${t.bal}：${(bal / 8).toFixed(1)}</p></div></div>`;
};
views.punch.bind = () => {
  $('#pe').onchange = (e) => { state.punchEmp = e.target.value; render(); };
  const btn = $('#doPunch');
  const today = todayStr();
  if (btn) btn.onclick = () => {
    const now = new Date().toTimeString().slice(0, 5);
    let p = store.punches.find((x) => x.empId === state.punchEmp && x.date === today);
    if (!p) { p = { empId: state.punchEmp, date: today, method: 'LINE GPS' }; store.punches.push(p); }
    if (!p.in) p.in = now; else p.out = now;
    save(); render(); toast('打卡成功 ' + now);
  };
  $('#pLeave').onclick = () => openModal(`<h2 style="margin-top:0">請假</h2><div class="form-grid"><label class="f">假別<select id="lt">${Object.entries(LEAVE_TYPES).filter(([k]) => k !== 'absent').map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('')}</select></label><label class="f">日期<input type="date" id="ld" value="${today}"></label><label class="f">時數<input type="number" id="lh" value="8" step="0.5"></label></div><label class="f">原因<input id="lr"></label><button class="btn pri" id="ls">送出</button>`, (root) => {
    $('#ls', root).onclick = () => { store.leaves.push({ id: uid(), empId: state.punchEmp, type: $('#lt', root).value, date: $('#ld', root).value, hours: +$('#lh', root).value, reason: $('#lr', root).value, status: 'pending' }); save(); closeModal(); toast('已送出，主管簽核後會通知你'); };
  });
  $('#pSlip').onclick = () => { state.payEmp = state.punchEmp; location.hash = 'payroll'; };
};

// 設定
views.settings = () => {
  const c = store.company;
  const R = rules();
  return `${head('公司設定', '法規參數預設照最新公告；公司如果給得比法律好（例如加班 1.5 倍），可以自己改。', '')}
  <div class="card"><div class="form-grid">
    <label class="f">公司名稱<input id="s_name" value="${esc(c.name)}"></label>
    <label class="f">統一編號<input id="s_tax" value="${esc(c.taxId || '')}"></label>
    <label class="f">發薪日（每月幾號）<input id="s_payday" type="number" value="${c.payday || 5}"></label>
    <label class="f">特休制度<select id="s_al"><option value="anniversary">週年制</option><option value="calendar">曆年制</option></select></label>
    <label class="f">加班計算單位<select id="s_unit">${[1, 15, 30, 60].map((u) => `<option value="${u}" ${(c.otUnitMinutes ?? 30) === u ? 'selected' : ''}>${u === 1 ? '以分鐘計' : '每 ' + u + ' 分鐘（未滿不計）'}</option>`).join('')}</select></label>
  </div><label><input type="checkbox" id="s_early" ${c.countEarlyArrival ? 'checked' : ''}> 提早到也算工時</label><br><label><input type="checkbox" id="s_ot" ${c.otRequiresApproval ? 'checked' : ''}> 加班需事先申請核准（未核准的超時只算到下班時間）</label></div>
  <h2>LINE 打卡範圍</h2><div class="card"><div class="form-grid">
    <label class="f">店的緯度<input id="g_lat" type="number" step="any" value="${c.punch?.lat ?? ''}"></label>
    <label class="f">店的經度<input id="g_lng" type="number" step="any" value="${c.punch?.lng ?? ''}"></label>
    <label class="f">可打卡距離（公尺）<input id="g_r" type="number" value="${c.punch?.radius ?? 150}"></label>
  </div><button class="btn sm" id="g_here">${ic('map-pin')} 我現在在店裡，用目前位置</button><p class="note">員工在這個距離內才能打卡；沒設定位置就不檢查距離（仍會記錄打卡位置）。</p></div>
  <h2>班別</h2><div class="card tbl-wrap"><table id="shiftTbl"><tr><th>名稱</th><th>上班</th><th>下班</th><th>休息（分）</th><th></th></tr>
  ${c.shifts.map((s, i) => `<tr><td><input data-s="${i}" data-k="name" value="${esc(s.name)}"></td><td><input type="time" data-s="${i}" data-k="start" value="${s.start}"></td><td><input type="time" data-s="${i}" data-k="end" value="${s.end}"></td><td><input type="number" data-s="${i}" data-k="breakMinutes" value="${s.breakMinutes}" style="width:80px"></td><td>${i ? `<button class="btn sm danger" data-sdel="${i}">刪</button>` : ''}</td></tr>`).join('')}</table>
  <button class="btn sm" id="addShift">＋ 班別</button></div>
  <h2>法規參數（${R.version}）</h2><div class="card"><div class="form-grid">
    <label class="f">基本工資（月）<input id="o_mw" type="number" placeholder="${R.minWageMonthly}" value="${c.ruleOverrides?.minWageMonthly ?? ''}"></label>
    <label class="f">基本工資（時）<input id="o_mh" type="number" placeholder="${R.minWageHourly}" value="${c.ruleOverrides?.minWageHourly ?? ''}"></label>
    <label class="f">平日加班前 2 小時倍率<input id="o_w1" type="number" step="0.01" placeholder="1.34" value="${c.ruleOverrides?.overtime?.weekdayFirst2 ?? ''}"></label>
    <label class="f">平日加班第 3–4 小時倍率<input id="o_w2" type="number" step="0.01" placeholder="1.67" value="${c.ruleOverrides?.overtime?.weekdayNext2 ?? ''}"></label>
    <label class="f">職災保險費率 %（依行業）<input id="o_occ" type="number" step="0.01" placeholder="${(R.laborInsurance.occupationalRate * 100).toFixed(2)}" value="${c.ruleOverrides?.laborInsurance?.occupationalRate ? c.ruleOverrides.laborInsurance.occupationalRate * 100 : ''}"></label>
    <label class="f">每月加班上限（小時）<input id="o_cap" type="number" placeholder="${R.monthlyOvertimeCap}" value="${c.ruleOverrides?.monthlyOvertimeCap ?? ''}"></label>
  </div><p class="note">留空＝照法規預設。法規年度依計薪月份自動切換（2026 年 12 月以前用 2026 年參數）。</p></div>
  <div class="row"><button class="btn pri" id="saveSet">儲存設定</button><span class="right"></span>${isCloud() ? '<button class="btn" id="logout">登出</button>' : '<button class="btn danger" id="reset">重設為示範資料</button>'}</div>`;
};
views.settings.bind = () => {
  $('#s_al').value = store.company.annualLeaveSystem || 'anniversary';
  document.querySelectorAll('[data-s]').forEach((i) => (i.onchange = () => { const s = store.company.shifts[i.dataset.s]; s[i.dataset.k] = i.dataset.k === 'breakMinutes' ? +i.value : i.value; }));
  document.querySelectorAll('[data-sdel]').forEach((b) => (b.onclick = () => { store.company.shifts.splice(+b.dataset.sdel, 1); save(); render(); }));
  $('#addShift').onclick = () => { store.company.shifts.push({ id: uid(), name: '新班別', start: '12:00', end: '21:00', breakMinutes: 60 }); save(); render(); };
  $('#saveSet').onclick = () => {
    const c = store.company;
    const n = (id) => ($(id).value === '' ? undefined : +$(id).value);
    c.punch = { lat: n('#g_lat'), lng: n('#g_lng'), radius: n('#g_r') || 150 };
    Object.assign(c, { name: $('#s_name').value, taxId: $('#s_tax').value, payday: n('#s_payday'), annualLeaveSystem: $('#s_al').value, otRequiresApproval: $('#s_ot').checked, otUnitMinutes: +$('#s_unit').value, countEarlyArrival: $('#s_early').checked });
    c.ruleOverrides = { minWageMonthly: n('#o_mw'), minWageHourly: n('#o_mh'), monthlyOvertimeCap: n('#o_cap'), overtime: { weekdayFirst2: n('#o_w1'), weekdayNext2: n('#o_w2') }, laborInsurance: { occupationalRate: n('#o_occ') !== undefined ? n('#o_occ') / 100 : undefined } };
    save(); render(); toast('已儲存');
  };
  $('#reset')?.addEventListener('click', () => { if (ask('清除所有資料、回到示範資料？')) { resetDemo(); render(); } });
  $('#logout')?.addEventListener('click', async () => { await cloud.flush(); await cloud.signOut(); location.reload(); });
  $('#g_here').onclick = () => navigator.geolocation?.getCurrentPosition((p) => { $('#g_lat').value = p.coords.latitude.toFixed(6); $('#g_lng').value = p.coords.longitude.toFixed(6); toast('已填入，記得按儲存設定'); }, () => toast('拿不到位置，請允許瀏覽器使用定位'), { enableHighAccuracy: true });
};

// ───────── 路由 ─────────
function render() {
  state.view = location.hash.slice(1) || 'home';
  if (!views[state.view]) state.view = 'home';
  if (state.view !== 'payroll') state.payEmp = null;
  renderNav();
  $('#view').innerHTML = views[state.view]();
  bindMonth();
  views[state.view].bind?.();
  if (state.view === 'home') bindLeaveButtons();
  $('#nav').classList.remove('open');
  window.lucide?.createIcons();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);
async function boot() {
  if (!isCloud()) return render();
  document.body.classList.add('cloud');
  $('#view').innerHTML = '<div class="loading">載入中…</div>';
  try {
    const cid = await authFlow();
    closeAuth();
    $('#view').innerHTML = '<div class="loading">載入資料中…</div>';
    await cloud.load(store, cid);
    if (!store.company.shifts?.length) { store.company.shifts = [{ id: uid(), name: '全日班', start: '09:00', end: '18:00', breakMinutes: 60 }]; save(); }
    $('.who').innerHTML = `<span>${esc(cloud.me.display_name || '')}</span><button class="btn sm" id="whoOut" title="登出">${ic('log-out')}</button>`;
    $('#whoOut').onclick = async () => { await cloud.flush(); await cloud.signOut(); location.reload(); };
    render();
    // 回到分頁時抓最新（員工 LINE 打卡、請假）
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || !cloud.stale() || cloud.status.saving || !document.querySelector('#modal.hidden')) return;
      if (!['home', 'attendance', 'leave', 'schedule', 'compliance'].includes(state.view)) return;
      const y = window.scrollY; await cloud.flush(); await cloud.load(store, cid); render(); window.scrollTo(0, y);
    };
    document.addEventListener('visibilitychange', refresh);
    setInterval(refresh, 30_000);
  } catch (x) {
    $('#view').innerHTML = `<div class="card empty">載入失敗：${esc(cloud.zhError(x))}<br><button class="btn" onclick="location.reload()">重新整理</button></div>`;
  }
}
boot();
