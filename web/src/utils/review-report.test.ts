import test from 'node:test'
import assert from 'node:assert/strict'

import type { Finding, Review } from '../api/types'
import { buildReviewReport } from './review-report.ts'

test('导出报告包含汇总与风险明细', () => {
  const review: Review = {
    id: 'R-1',
    file_id: 'F-1',
    filename: '劳动合同.pdf',
    status: 'succeeded',
    risk_level: 'medium',
    score: 75,
    clause_pass_rate: 0.9,
    counts: { high: 0, medium: 1, low: 0 },
    task_id: 'T-1',
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
  }
  const finding: Finding = {
    id: 'F-1',
    review_id: 'R-1',
    rule_id: 'R-WAGE-UNDER-MIN',
    severity: 'medium',
    title: '约定工资低于当地最低工资标准',
    clause_ref: { section: '第四条', page: 0, bbox: [0, 0, 0, 0] },
    evidence: '月工资 1500 元',
    legal_basis: [],
    suggestion: { type: 'rewrite', original: '', revised: '工资不低于 1900 元', reason: '' },
    economic_impact: null,
  }
  const report = buildReviewReport(review, [finding])
  for (const want of ['劳动合同.pdf', '合规分：75', '月工资 1500 元', '工资不低于 1900 元']) {
    assert.ok(report.includes(want), `缺少 ${want}`)
  }
})
