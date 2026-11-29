// 维权工具箱用到的经济补偿估算。
//
// 抽成纯函数是为了把法定口径和页面分开：N、N+1、2N 只是三种展示口径，
// 真正容易错的是“六个月以上不满一年按一年算”这条规则，这里单独测。

export type CompensationFormula = 'N' | 'N1' | '2N'

export interface CompensationInput {
  start: string
  end: string
  monthlyWage: number
  formula: CompensationFormula
}

export interface CompensationResult {
  months: number
  amount: number
}

/** 计算法定经济补偿月数。 */
export function compensationMonths(start: Date, end: Date): number | null {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return null

  let years = end.getFullYear() - start.getFullYear()
  let months = end.getMonth() - start.getMonth()
  if (end.getDate() < start.getDate()) months--
  if (months < 0) {
    years--
    months += 12
  }

  // 不满六个月按半个月，六个月以上不满一年按一年。
  const fraction = months >= 6 ? 1 : months > 0 ? 0.5 : 0
  return years + fraction
}

/** 按公式算出金额；入参不完整时返回 null。 */
export function calculateCompensation(input: CompensationInput): CompensationResult | null {
  if (input.monthlyWage <= 0) return null
  const base = compensationMonths(new Date(input.start), new Date(input.end))
  if (base === null) return null

  const months = input.formula === '2N' ? base * 2 : input.formula === 'N1' ? base + 1 : base
  return {
    months,
    amount: Math.round(months * input.monthlyWage * 100) / 100,
  }
}
