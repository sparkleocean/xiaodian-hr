// 特休（勞基法 38 條）：週年制計算，也可轉曆年制（按比例）
export function annualLeaveDaysBySeniority(months) {
  if (months < 6) return 0;
  if (months < 12) return 3;
  const y = Math.floor(months / 12);
  if (y < 2) return 7;
  if (y < 3) return 10;
  if (y < 5) return 14;
  if (y < 10) return 15;
  return Math.min(30, 15 + (y - 9));
}

export function monthsBetween(start, end) {
  const s = new Date(start), e = new Date(end);
  let m = (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth());
  if (e.getDate() < s.getDate()) m -= 1;
  return m;
}

function addMonths(date, n) {
  const d = new Date(date);
  const day = d.getDate();
  d.setMonth(d.getMonth() + n);
  if (d.getDate() < day) d.setDate(0);
  return d;
}
const iso = (d) => d.toISOString().slice(0, 10);

/** 週年制：列出到 asOf 為止取得的每段特休（取得日、天數、到期日） */
export function anniversaryGrants(startDate, asOf) {
  const grants = [];
  const pushIf = (months) => {
    const at = addMonths(startDate, months);
    if (at <= new Date(asOf)) {
      const days = annualLeaveDaysBySeniority(months);
      const nextM = months === 6 ? 12 : months + 12;
      grants.push({ grantedOn: iso(at), days, expiresOn: iso(new Date(addMonths(startDate, nextM).getTime() - 86400000)) });
    }
  };
  pushIf(6);
  for (let m = 12; m <= 12 * 60; m += 12) {
    if (addMonths(startDate, m) > new Date(asOf)) break;
    pushIf(m);
  }
  return grants;
}

/** 曆年制：該曆年可休天數（依當年各週年段按比例加總，取到 0.5 天由公司決定，這裡保留兩位小數） */
export function calendarYearDays(startDate, year) {
  const yStart = new Date(`${year}-01-01`), yEnd = new Date(`${year + 1}-01-01`);
  const yearMs = yEnd - yStart;
  let total = 0;
  const all = anniversaryGrants(startDate, `${year + 1}-12-31`);
  for (const g of all) {
    const gs = new Date(g.grantedOn), ge = new Date(new Date(g.expiresOn).getTime() + 86400000);
    const periodMs = ge - gs;
    const overlap = Math.max(0, Math.min(ge, yEnd) - Math.max(gs, yStart));
    if (overlap > 0) total += g.days * (overlap / periodMs) * (periodMs / yearMs) * (yearMs / periodMs);
  }
  return Math.round(total * 100) / 100;
}

/** 現在可用的特休餘額 */
export function annualLeaveBalance(startDate, asOf, usedHoursByGrant = {}, hoursPerDay = 8) {
  const grants = anniversaryGrants(startDate, asOf);
  const current = grants.filter((g) => g.expiresOn >= asOf);
  return current.map((g) => ({
    ...g,
    hours: g.days * hoursPerDay,
    usedHours: usedHoursByGrant[g.grantedOn] || 0,
    remainingHours: g.days * hoursPerDay - (usedHoursByGrant[g.grantedOn] || 0),
  }));
}

/** 其他法定假上限（日），供請假檢核 */
export const LEAVE_LIMITS = {
  personal: { days: 14, note: '一年 14 日，不給薪' },
  family: { days: 7, note: '一年 7 日，併入事假' },
  sick: { days: 30, note: '未住院一年 30 日，半薪；10 日內不得扣全勤' },
  menstrual: { days: 12, note: '每月 1 日，全年 3 日不併入病假' },
  marriage: { days: 8, note: '8 日，全薪' },
  maternity: { days: 98, note: '2027 起 14 週' },
  paternity: { days: 14, note: '2027 起陪產檢及陪產假 14 日' },
  prenatal: { days: 7, note: '產檢假 7 日' },
};
