import { DEFAULT_RULES, gradeFor } from './rules.js';

const r0 = (n) => Math.round(n);
const H = 60;

/** 假別：給薪比例（1 = 全薪, 0.5 = 半薪, 0 = 不給薪）與是否影響全勤 */
export const LEAVE_TYPES = {
  annual: { name: '特休', paid: 1, affectsAttendance: false },
  sick: { name: '普通傷病假', paid: 0.5, affectsAttendance: false }, // 一年 10 日內不得扣全勤（另計）
  personal: { name: '事假', paid: 0, affectsAttendance: true },
  family: { name: '家庭照顧假', paid: 0, affectsAttendance: false },
  menstrual: { name: '生理假', paid: 0.5, affectsAttendance: false },
  marriage: { name: '婚假', paid: 1, affectsAttendance: false },
  funeral: { name: '喪假', paid: 1, affectsAttendance: false },
  official: { name: '公假', paid: 1, affectsAttendance: false },
  injury: { name: '公傷病假', paid: 1, affectsAttendance: false },
  maternity: { name: '產假', paid: 1, affectsAttendance: false },
  prenatal: { name: '產檢假', paid: 1, affectsAttendance: false },
  paternity: { name: '陪產檢及陪產假', paid: 1, affectsAttendance: false },
  parental: { name: '育兒假', paid: 0, affectsAttendance: false },
  absent: { name: '曠職', paid: 0, affectsAttendance: true },
};

/** 平日每小時工資額 */
export function hourlyRateOf(emp, rules = DEFAULT_RULES) {
  if (emp.payType === 'hourly') return emp.hourlyRate;
  if (emp.payType === 'daily') return emp.dailyRate / rules.dailyHours;
  // 月薪：（本薪＋經常性給與）÷30÷8
  const regular = (emp.baseSalary || 0) + sumBy(emp.allowances, (a) => (a.regular !== false ? a.amount : 0));
  return regular / 30 / rules.dailyHours;
}

/**
 * 單日加班費分解。day.type：work 工作日 / rest 休息日 / holiday 國定假日・特休日出勤 / regular 例假（天災等例外）
 * 回傳 { normalHours, otHours, otPay, items:[{label,hours,mult}] }
 */
export function dayOvertime(day, rate, rules = DEFAULT_RULES) {
  const o = rules.overtime;
  const h = (day.workedMinutes || 0) / H;
  const items = [];
  const add = (label, hours, mult) => {
    if (hours > 0) items.push({ label, hours, mult, pay: rate * hours * mult });
  };
  let normal = 0;
  if (day.type === 'work') {
    normal = Math.min(h, rules.dailyHours);
    const ot = Math.max(0, h - rules.dailyHours);
    add('平日加班 前2小時', Math.min(ot, 2), o.weekdayFirst2);
    add('平日加班 第3–4小時', Math.max(0, Math.min(ot - 2, 2)), o.weekdayNext2);
  } else if (day.type === 'rest') {
    add('休息日 前2小時', Math.min(h, 2), o.restFirst2);
    add('休息日 第3–8小時', Math.max(0, Math.min(h - 2, 6)), o.restNext6);
    add('休息日 第9–12小時', Math.max(0, Math.min(h - 8, 4)), o.restOver8);
  } else if (day.type === 'holiday' || day.type === 'regular') {
    const label = day.type === 'holiday' ? '國定假日出勤' : '例假出勤';
    add(`${label} 8小時內加倍`, Math.min(h, 8), o.holidayInside8);
    const ot = Math.max(0, h - 8);
    add(`${label} 超過8小時 前2小時`, Math.min(ot, 2), o.holidayOver8First2);
    add(`${label} 超過8小時 第3–4小時`, Math.max(0, Math.min(ot - 2, 2)), o.holidayOver8Next2);
  }
  const otHours = items.reduce((s, i) => s + i.hours, 0);
  return { normalHours: normal, otHours, otPay: items.reduce((s, i) => s + i.pay, 0), items, workedHours: h };
}

/** 勞保（含就保）、職災、墊償 */
export function laborInsurance(emp, rules = DEFAULT_RULES, insuredDays = 30) {
  const L = rules.laborInsurance;
  if (emp.laborInsured === false) return { grade: 0, employee: 0, employer: 0, detail: {} };
  const grade = emp.laborGradeOverride || gradeFor(insurableWage(emp, rules), L.grades);
  const f = Math.min(insuredDays, 30) / 30;
  const empRate = emp.employmentInsured === false ? 0 : L.employmentRate;
  const ordinaryEmp = r0(grade * L.rate * L.employeeShare * f);
  const employmentEmp = r0(grade * empRate * L.employeeShare * f);
  const ordinaryEr = r0(grade * L.rate * L.employerShare * f);
  const employmentEr = r0(grade * empRate * L.employerShare * f);
  const occupational = r0(grade * L.occupationalRate * f);
  const arrears = r0(grade * L.wageArrearsRate * f);
  return {
    grade,
    employee: ordinaryEmp + employmentEmp,
    employer: ordinaryEr + employmentEr + occupational + arrears,
    detail: { ordinaryEmp, employmentEmp, ordinaryEr, employmentEr, occupational, arrears },
  };
}

/** 健保（本人＋眷屬，最多計 3 口） */
export function healthInsurance(emp, rules = DEFAULT_RULES) {
  const HI = rules.healthInsurance;
  if (emp.healthInsured === false) return { grade: 0, employee: 0, employer: 0 };
  const grade = emp.healthGradeOverride || gradeFor(insurableWage(emp, rules), HI.grades);
  const per = r0(grade * HI.rate * HI.employeeShare);
  const deps = Math.min(emp.dependents || 0, HI.maxDependentsCharged);
  const employee = per * (1 + deps);
  const employer = r0(grade * HI.rate * HI.employerShare * (1 + HI.avgDependents));
  return { grade, employee, employer, perPerson: per, dependentsCharged: deps };
}

/** 勞退：雇主 6%＋員工自提 0–6% */
export function pension(emp, rules = DEFAULT_RULES) {
  if (emp.pensionEnrolled === false) return { grade: 0, employer: 0, employee: 0 };
  const grade = emp.pensionGradeOverride || gradeFor(insurableWage(emp, rules), rules.pension.grades);
  const employer = r0(grade * (emp.pensionEmployerRate ?? rules.pension.employerRate));
  const employee = r0(grade * Math.min(emp.pensionSelfRate || 0, 0.06));
  return { grade, employer, employee };
}

/** 投保用月薪資：本薪＋經常性給與（時薪/日薪用預估月工時或天數） */
export function insurableWage(emp, rules = DEFAULT_RULES) {
  const allow = sumBy(emp.allowances, (a) => (a.insurable !== false ? a.amount : 0));
  if (emp.payType === 'hourly') return emp.hourlyRate * (emp.expectedMonthlyHours || 0) + allow;
  if (emp.payType === 'daily') return emp.dailyRate * (emp.expectedMonthlyDays || 0) + allow;
  return (emp.baseSalary || 0) + allow;
}

/**
 * 計算一位員工的當月薪資。
 * month = { days:[{date,type,workedMinutes}], leaves:[{type,hours}], bonuses:[{name,amount}],
 *           deductions:[{name,amount}], unusedAnnualLeaveDays, insuredDays, ytdBonus }
 */
export function computePayroll(emp, month, rules = DEFAULT_RULES) {
  const rate = hourlyRateOf(emp, rules);
  const earnings = [];
  const deductions = [];
  const warnings = [];
  const days = month.days || [];

  // 1. 本薪
  let normalHours = 0;
  const ot = { hours: 0, pay: 0, items: [] };
  for (const d of days) {
    const r = dayOvertime(d, rate, rules);
    normalHours += r.normalHours;
    ot.hours += r.otHours;
    ot.pay += r.otPay;
    for (const it of r.items) ot.items.push({ date: d.date, ...it });
  }
  if (emp.payType === 'monthly') {
    earnings.push({ code: 'base', name: '本薪', amount: emp.baseSalary, taxable: true });
  } else if (emp.payType === 'daily') {
    const workDays = days.filter((d) => d.type === 'work' && d.workedMinutes > 0).length;
    earnings.push({ code: 'base', name: `日薪 ${emp.dailyRate} × ${workDays} 天`, amount: r0(emp.dailyRate * workDays), taxable: true });
  } else {
    earnings.push({ code: 'base', name: `時薪 ${emp.hourlyRate} × ${round2(normalHours)} 小時`, amount: r0(emp.hourlyRate * normalHours), taxable: true });
    // 時薪人員：國定假日出勤當日工資本身也要給（加倍的另一半在加班項）
    const holH = days.filter((d) => d.type === 'holiday' || d.type === 'regular').reduce((s, d) => s + Math.min(d.workedMinutes / H, 8), 0);
    if (holH > 0) earnings.push({ code: 'holidayBase', name: `國定假日出勤工資 ${round2(holH)} 小時`, amount: r0(emp.hourlyRate * holH), taxable: true });
  }

  // 2. 津貼
  for (const a of emp.allowances || []) {
    if (!a.amount) continue;
    if (a.code === 'attendance') continue; // 全勤另算
    let taxable = a.taxable !== false;
    let amount = a.amount;
    if (a.code === 'meal') {
      const free = Math.min(amount, rules.mealAllowanceTaxFree);
      if (free > 0) earnings.push({ code: 'meal', name: a.name || '伙食津貼', amount: free, taxable: false });
      amount -= free;
      if (amount <= 0) continue;
      taxable = true;
      earnings.push({ code: 'mealTaxable', name: `${a.name || '伙食津貼'}（超過免稅額）`, amount, taxable });
      continue;
    }
    earnings.push({ code: a.code || 'allowance', name: a.name, amount, taxable });
  }

  // 3. 全勤獎金（事假、曠職依比例扣；病假一年 10 日內不扣）
  const att = (emp.allowances || []).find((a) => a.code === 'attendance');
  if (att && att.amount) {
    const leaves = month.leaves || [];
    const lostHours = leaves.filter((l) => LEAVE_TYPES[l.type]?.affectsAttendance).reduce((s, l) => s + l.hours, 0);
    const sickOver = Math.max(0, (month.ytdSickHours || 0) + sumBy(leaves, (l) => (l.type === 'sick' ? l.hours : 0)) - 80 - Math.max(0, (month.ytdSickHours || 0) - 80));
    const lossH = lostHours + sickOver;
    const keep = emp.attendanceRule === 'all-or-nothing' ? (lossH > 0 ? 0 : 1) : Math.max(0, 1 - lossH / 240);
    const amt = r0(att.amount * keep);
    earnings.push({ code: 'attendance', name: att.name || '全勤獎金', amount: amt, taxable: true });
    if (amt < att.amount) warnings.push(`全勤獎金依請假比例扣 ${att.amount - amt} 元`);
  }

  // 4. 加班費（每月 46 小時內免稅）
  if (ot.pay > 0) {
    const cap = rules.monthlyOvertimeCap;
    const weekdayRestH = ot.items.filter((i) => !i.label.includes('8小時內加倍')).reduce((s, i) => s + i.hours, 0);
    const freeRatio = weekdayRestH > cap ? cap / weekdayRestH : 1;
    const otPay = r0(ot.pay);
    const freePart = r0(otPay * freeRatio);
    earnings.push({ code: 'overtime', name: `加班費（${round2(ot.hours)} 小時）`, amount: freePart, taxable: false });
    if (otPay - freePart > 0) earnings.push({ code: 'overtimeTaxable', name: '加班費（超過 46 小時應稅部分）', amount: otPay - freePart, taxable: true });
    if (weekdayRestH > cap) warnings.push(`本月延長工時 ${round2(weekdayRestH)} 小時，超過上限 ${cap} 小時`);
  }

  // 5. 請假：月薪扣、時薪補給薪假
  for (const l of month.leaves || []) {
    const t = LEAVE_TYPES[l.type];
    if (!t || !l.hours) continue;
    if (emp.payType === 'monthly') {
      const ded = r0(rate * l.hours * (1 - t.paid));
      if (ded > 0) deductions.push({ code: 'leave', name: `${t.name} ${l.hours} 小時扣薪`, amount: ded });
    } else {
      const pay = r0(rate * l.hours * t.paid);
      if (pay > 0) earnings.push({ code: 'leavePay', name: `${t.name} ${l.hours} 小時`, amount: pay, taxable: true });
    }
  }

  // 6. 特休未休折現
  if (month.unusedAnnualLeaveDays > 0) {
    const dayWage = emp.payType === 'monthly' ? (emp.baseSalary + sumBy(emp.allowances, (a) => (a.regular !== false ? a.amount : 0))) / 30 : rate * rules.dailyHours;
    earnings.push({ code: 'annualCashout', name: `特休未休折現 ${month.unusedAnnualLeaveDays} 日`, amount: r0(dayWage * month.unusedAnnualLeaveDays), taxable: true });
  }

  // 7. 獎金
  for (const b of month.bonuses || []) earnings.push({ code: 'bonus', name: b.name, amount: b.amount, taxable: true, isBonus: true });

  // 8. 勞健保、勞退
  const li = laborInsurance(emp, rules, month.insuredDays ?? 30);
  const hi = healthInsurance(emp, rules);
  const pe = pension(emp, rules);
  if (li.employee) deductions.push({ code: 'labor', name: `勞保費（級距 ${li.grade}）`, amount: li.employee });
  if (hi.employee) deductions.push({ code: 'health', name: `健保費（級距 ${hi.grade}，眷屬 ${hi.dependentsCharged} 口）`, amount: hi.employee });
  if (pe.employee) deductions.push({ code: 'pensionSelf', name: `勞退自提 ${(emp.pensionSelfRate * 100).toFixed(0)}%`, amount: pe.employee });

  const gross = sumBy(earnings, (e) => e.amount);

  // 9. 二代健保補充保費
  const HI = rules.healthInsurance;
  let supplement = 0;
  const bonusThisMonth = sumBy(month.bonuses, (b) => b.amount);
  if (emp.healthInsured !== false && bonusThisMonth > 0) {
    const limit = hi.grade * 4;
    const ytd = month.ytdBonus || 0;
    const excess = Math.max(0, ytd + bonusThisMonth - Math.max(limit, ytd));
    supplement = r0(Math.min(excess, 10000000) * HI.supplementRate);
  } else if (emp.healthInsured === false && gross >= rules.minWageMonthly) {
    // 兼職（未在本公司投保健保）單次給付達基本工資
    supplement = r0(gross * HI.supplementRate);
  }
  if (supplement) deductions.push({ code: 'supplement', name: '二代健保補充保費', amount: supplement });

  // 10. 所得稅扣繳（自提勞退可自薪資所得減除）
  const taxableIncome = sumBy(earnings, (e) => (e.taxable ? e.amount : 0)) - pe.employee;
  let tax = 0;
  const T = rules.tax;
  if (emp.residency === 'nonresident') {
    tax = r0(taxableIncome * (taxableIncome <= rules.minWageMonthly * 1.5 ? T.nonResidentLowRate : T.nonResidentRate));
  } else if (emp.taxMethod === 'fixed5') {
    tax = r0(taxableIncome * T.residentRate);
  } else if (taxableIncome >= T.residentThreshold) {
    tax = r0(taxableIncome * T.residentRate);
  }
  if (emp.extraTaxWithholding) tax += emp.extraTaxWithholding;
  if (tax) deductions.push({ code: 'tax', name: '所得稅扣繳', amount: tax });

  for (const d of month.deductions || []) deductions.push({ code: 'other', name: d.name, amount: d.amount });
  for (const d of emp.fixedDeductions || []) deductions.push({ code: 'fixed', name: d.name, amount: d.amount });

  const totalDeduction = sumBy(deductions, (d) => d.amount);
  const net = gross - totalDeduction;

  // 基本工資檢查
  if (emp.payType === 'monthly' && (emp.baseSalary + sumBy(emp.allowances, (a) => (a.regular !== false && a.code !== 'attendance' ? a.amount : 0))) < rules.minWageMonthly && !emp.partTime) {
    warnings.push(`月薪低於基本工資 ${rules.minWageMonthly}`);
  }
  if (emp.payType === 'hourly' && emp.hourlyRate < rules.minWageHourly) warnings.push(`時薪低於基本工資 ${rules.minWageHourly}`);

  const employerCost = {
    labor: li.employer,
    health: hi.employer,
    pension: pe.employer,
  };
  employerCost.total = gross + li.employer + hi.employer + pe.employer;

  return {
    employeeId: emp.id,
    hourlyRate: round2(rate),
    earnings,
    deductions,
    gross,
    totalDeduction,
    net,
    overtime: { hours: round2(ot.hours), items: ot.items },
    insurance: { labor: li, health: hi, pension: pe },
    employerCost,
    taxableIncome,
    warnings,
  };
}

/** 雇主二代健保補充保費：（當月薪資總額 − 員工健保投保金額總額）× 2.11% */
export function employerSupplement(results, rules = DEFAULT_RULES) {
  const payroll = sumBy(results, (r) => r.gross);
  const insured = sumBy(results, (r) => r.insurance.health.grade);
  return r0(Math.max(0, payroll - insured) * rules.healthInsurance.supplementRate);
}

function sumBy(arr, f) {
  return (arr || []).reduce((s, x) => s + (f(x) || 0), 0);
}
function round2(n) {
  return Math.round(n * 100) / 100;
}
