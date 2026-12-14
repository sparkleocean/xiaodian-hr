// 排班與出勤合規檢查（勞基法 30、32、34、36 條）
// shifts: [{date:'2027-01-04', start:'09:00', end:'18:00', breakMinutes:60, type:'work'|'rest'|'regular'|'holiday'|'off'}]

const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const dayMs = 86400000;

export function shiftMinutes(s) {
  if (!s.start || !s.end) return 0;
  let a = toMin(s.start), b = toMin(s.end);
  if (b <= a) b += 1440; // 跨日班
  return Math.max(0, b - a - (s.breakMinutes || 0));
}

export function checkSchedule(shifts, opts = {}) {
  const issues = [];
  const cap = opts.monthlyOvertimeCap ?? 46;
  const sorted = [...shifts].sort((x, y) => x.date.localeCompare(y.date));
  const isWork = (s) => s.start && s.end && shiftMinutes(s) > 0;

  // 1. 每 7 日至少 1 日例假（不得連續工作超過 6 日）
  let run = 0, prevDate = null;
  for (const s of sorted) {
    const d = new Date(s.date);
    if (prevDate && (d - prevDate) / dayMs > 1) run = 0;
    if (isWork(s)) {
      run++;
      if (run === 7) issues.push({ level: 'error', date: s.date, code: 'seven-day', msg: '連續工作第 7 天，違反七休一（每 7 日應有 1 日例假）' });
    } else run = 0;
    prevDate = d;
  }

  // 2. 每日工時含加班不得超過 12 小時
  for (const s of sorted) {
    const m = shiftMinutes(s);
    if (m > 12 * 60) issues.push({ level: 'error', date: s.date, code: 'daily-12', msg: `當日工時 ${(m / 60).toFixed(1)} 小時，超過 12 小時上限` });
    if (s.type === 'regular' && isWork(s)) issues.push({ level: 'error', date: s.date, code: 'regular-day', msg: '例假日排班：除天災、事變或突發事件不得出勤' });
    // 連續工作 4 小時應有 30 分鐘休息
    if (m > 4 * 60 && (s.breakMinutes || 0) < 30) issues.push({ level: 'warn', date: s.date, code: 'break', msg: '連續工作 4 小時應給至少 30 分鐘休息' });
  }

  // 3. 輪班換班間隔至少 11 小時
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    if (!isWork(a) || !isWork(b)) continue;
    let endA = new Date(a.date).getTime() + toMin(a.end) * 60000;
    if (toMin(a.end) <= toMin(a.start)) endA += dayMs;
    const startB = new Date(b.date).getTime() + toMin(b.start) * 60000;
    const gapH = (startB - endA) / 3600000;
    if (gapH >= 0 && gapH < 11) issues.push({ level: 'error', date: b.date, code: 'rest-11h', msg: `與前一班只間隔 ${gapH.toFixed(1)} 小時，輪班間隔應至少 11 小時` });
  }

  // 4. 每月延長工時
  const byMonth = {};
  for (const s of sorted) {
    const m = shiftMinutes(s);
    const k = s.date.slice(0, 7);
    let ot = 0;
    if (s.type === 'rest') ot = m;
    else if (s.type === 'work' || !s.type) ot = Math.max(0, m - 8 * 60);
    byMonth[k] = (byMonth[k] || 0) + ot;
  }
  for (const [k, m] of Object.entries(byMonth)) {
    if (m / 60 > cap) issues.push({ level: 'error', date: k, code: 'monthly-ot', msg: `${k} 延長工時 ${(m / 60).toFixed(1)} 小時，超過每月 ${cap} 小時` });
  }
  return issues;
}

/** 出勤紀錄檢查：缺卡、遲到早退 */
export function checkAttendance(records, shifts) {
  const issues = [];
  const byDate = Object.fromEntries(shifts.map((s) => [s.date, s]));
  for (const r of records) {
    const s = byDate[r.date];
    if (!r.in || !r.out) issues.push({ level: 'warn', date: r.date, code: 'missing-punch', msg: '缺上班或下班打卡' });
    if (s && s.start && r.in && toMin(r.in) > toMin(s.start)) issues.push({ level: 'info', date: r.date, code: 'late', msg: `遲到 ${toMin(r.in) - toMin(s.start)} 分鐘` });
    if (s && s.end && r.out && toMin(r.out) < toMin(s.end) && toMin(s.end) > toMin(s.start)) issues.push({ level: 'info', date: r.date, code: 'early', msg: `早退 ${toMin(s.end) - toMin(r.out)} 分鐘` });
  }
  return issues;
}
