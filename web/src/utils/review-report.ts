import type { Finding, Review } from '../api/types'
import { SEVERITY_LABEL } from './findings.ts'

// 审查报告导出。先给纯文本，是因为浏览器原生保存最快，
// 不再为此引入 PDF 渲染依赖；文本内容足够 lawyers/用户核对结论。

export function buildReviewReport(review: Review, findings: readonly Finding[]): string {
  const lines: string[] = []
  lines.push('# 劳动合同审查报告')
  lines.push('')
  lines.push(`- 合同文件：${review.filename || review.file_id}`)
  lines.push(`- 审查状态：${review.status}`)
  lines.push(`- 合规分：${review.score}`)
  lines.push(`- 风险等级：${review.risk_level}`)
  lines.push(`- 风险数量：高 ${review.counts.high} / 中 ${review.counts.medium} / 低 ${review.counts.low}`)
  lines.push(`- 条款通过率：${Math.round(review.clause_pass_rate * 100)}%`)

  if (findings.length === 0) {
    lines.push('', '本次审查未发现命中规则的风险。')
    return lines.join('\n')
  }

  lines.push('', '## 风险明细', '')
  findings.forEach((finding, index) => {
    lines.push(`${index + 1}. ${finding.title}`)
    lines.push(`   - 等级：${SEVERITY_LABEL[finding.severity]}`)
    if (finding.clause_ref?.section) {
      lines.push(`   - 位置：${finding.clause_ref.section}（第 ${finding.clause_ref.page + 1} 页）`)
    }
    if (finding.evidence) lines.push(`   - 原文证据：${finding.evidence}`)
    if (finding.legal_basis?.length) {
      lines.push(`   - 法条依据：${finding.legal_basis.map((basis) => `${basis.law} ${basis.article}`).join('；')}`)
    }
    if (finding.suggestion?.revised) lines.push(`   - 修改建议：${finding.suggestion.revised}`)
  })

  lines.push('', '报告仅供参考，不构成法律意见。')
  return lines.join('\n')
}

export function downloadReviewReport(review: Review, findings: readonly Finding[]): void {
  const blob = new Blob([buildReviewReport(review, findings)], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${review.filename || '审查报告'}.txt`
  anchor.click()
  URL.revokeObjectURL(url)
}
