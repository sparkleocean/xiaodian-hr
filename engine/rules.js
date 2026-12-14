// 法規參數（預設 2027/1/1 起）。全部可在「公司設定 > 法規參數」覆寫。
// 數字更新時只改這裡；公司可自訂（法規會調、公司可優於法令）。

const FULL_GRADES_2027 = [
  30900, 31800, 33300, 34800, 36300, 38200, 40100, 42000, 43900, 45800,
];
const PART_TIME_LOW = [
  11100, 12540, 13500, 15840, 16500, 17280, 17880, 19047, 20008, 21009,
  22000, 23100, 24000, 25250, 26400, 27600, 28800,
];
const HEALTH_HIGH = [
  48200, 50600, 53000, 55400, 57800, 60800, 63800, 66800, 69800, 72800,
  76500, 80200, 83900, 87600, 92100, 96600, 101100, 105600, 110100,
  115500, 120900, 126300, 131700, 137100, 142500, 147900, 150000,
  156400, 162800, 169200, 175600, 182000, 189500, 197000, 204500,
  212000, 219500, 228200, 236900, 245600, 254300, 263000, 273000,
  283000, 293000, 303000, 313000,
];
const PENSION_LOW = [1500, 3000, 4500, 6000, 7500, 8700, 9900];

export const DEFAULT_RULES = {
  version: '2027-01',
  minWageMonthly: 30900,
  minWageHourly: 205,
  dailyHours: 8,
  monthlyOvertimeCap: 46, // 一般上限；經工會/勞資會議同意可 54（三個月 138）
  // 加班倍率（勞基法 24 條、39 條、40 條）
  overtime: {
    weekdayFirst2: 4 / 3, // 1.34（實務以 4/3 計，避免四捨五入誤差）
    weekdayNext2: 5 / 3, // 1.67
    restFirst2: 4 / 3, // 休息日：工資之外另加 1又1/3
    restNext6: 5 / 3, // 3–8 小時另加 1又2/3
    restOver8: 8 / 3, // 9–12 小時另加 2又2/3
    holidayInside8: 1, // 國定假日/特休日出勤：8 小時內加給 1 倍
    holidayOver8First2: 4 / 3,
    holidayOver8Next2: 5 / 3,
  },
  laborInsurance: {
    rate: 0.12, // 普通事故
    employmentRate: 0.01, // 就業保險（65 歲以上、雇主/外籍未適用者免）
    employeeShare: 0.2,
    employerShare: 0.7,
    occupationalRate: 0.0021, // 職災保險，依行業別（雇主全額），公司自填
    wageArrearsRate: 0.00025, // 積欠工資墊償基金（雇主）
    grades: [...PART_TIME_LOW, ...FULL_GRADES_2027],
  },
  healthInsurance: {
    rate: 0.0517,
    employeeShare: 0.3,
    employerShare: 0.6,
    avgDependents: 0.56, // 雇主負擔平均眷口數（健保署每年公告）
    maxDependentsCharged: 3,
    grades: [...FULL_GRADES_2027, ...HEALTH_HIGH],
    supplementRate: 0.0211, // 二代健保補充保費
  },
  pension: {
    employerRate: 0.06,
    grades: [...PENSION_LOW, ...PART_TIME_LOW, ...FULL_GRADES_2027, ...HEALTH_HIGH.filter((g) => g <= 150000)],
  },
  tax: {
    // 薪資扣繳：居住者「每月薪資未達門檻免扣」或公司選擇固定 5%；非居住者
    residentThreshold: 88501, // 依當年度薪資所得扣繳稅額表起扣點，可改
    residentRate: 0.05,
    nonResidentLowRate: 0.06, // ≤ 基本工資 1.5 倍
    nonResidentRate: 0.18,
  },
  mealAllowanceTaxFree: 3000,
};

/** 依實際月薪找投保級距（取「大於或等於薪資」的最小級距；超過上限取上限） */
export function gradeFor(salary, grades) {
  const sorted = [...grades].sort((a, b) => a - b);
  for (const g of sorted) if (g >= salary) return g;
  return sorted[sorted.length - 1];
}

/** 合併公司自訂參數（深層） */
export function mergeRules(base, override) {
  if (!override) return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object') {
      out[k] = mergeRules(base[k], v);
    } else out[k] = v;
  }
  return out;
}

/** 2026 年度參數（2026/12 以前的月份用） */
export const RULES_2026 = mergeRules(DEFAULT_RULES, {
  version: '2026',
  minWageMonthly: 29500,
  minWageHourly: 196,
  laborInsurance: { rate: 0.115, grades: [...PART_TIME_LOW, 29500, 30300, ...FULL_GRADES_2027.slice(1)] },
  healthInsurance: { grades: [29500, 30300, ...FULL_GRADES_2027.slice(1), ...HEALTH_HIGH] },
  pension: { grades: [...PENSION_LOW, ...PART_TIME_LOW, 29500, 30300, ...FULL_GRADES_2027.slice(1), ...HEALTH_HIGH.filter((g) => g <= 150000)] },
});

/** 依計薪月份取年度參數，再套公司自訂 */
export function rulesForMonth(ym, overrides) {
  const base = ym < '2027-01' ? RULES_2026 : DEFAULT_RULES;
  return mergeRules(base, overrides);
}

/** 勞基法國定假日（民營事業適用；落在例假/休息日時應另擇日補休） */
export const NATIONAL_HOLIDAYS = {
  '2026-12-25': '行憲紀念日',
  '2027-01-01': '開國紀念日',
  '2027-02-04': '小年夜',
  '2027-02-05': '農曆除夕',
  '2027-02-06': '春節',
  '2027-02-07': '春節',
  '2027-02-08': '春節',
  '2027-02-28': '和平紀念日',
  '2027-04-04': '兒童節',
  '2027-04-05': '清明節',
  '2027-05-01': '勞動節',
  '2027-06-09': '端午節',
  '2027-09-15': '中秋節',
  '2027-09-28': '教師節',
  '2027-10-10': '國慶日',
  '2027-10-25': '臺灣光復暨金門古寧頭大捷紀念日',
  '2027-12-25': '行憲紀念日',
};
