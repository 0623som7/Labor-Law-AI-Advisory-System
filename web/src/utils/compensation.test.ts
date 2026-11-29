import test from 'node:test'
import assert from 'node:assert/strict'

import { calculateCompensation, compensationMonths } from './compensation.ts'

test('六个月按一年，不满六个月按半个月', () => {
  assert.equal(compensationMonths(new Date('2024-01-01'), new Date('2024-07-01')), 1)
  assert.equal(compensationMonths(new Date('2024-01-01'), new Date('2024-05-01')), 0.5)
})

test('一年半以上不满两年按两年', () => {
  assert.equal(compensationMonths(new Date('2024-01-01'), new Date('2025-09-01')), 2)
})

test('三种公式分别算 N、N+1、2N', () => {
  const input = { start: '2024-01-01', end: '2025-01-01', monthlyWage: 8000 }
  assert.deepEqual(calculateCompensation({ ...input, formula: 'N' }), { months: 1, amount: 8000 })
  assert.deepEqual(calculateCompensation({ ...input, formula: 'N1' }), { months: 2, amount: 16000 })
  assert.deepEqual(calculateCompensation({ ...input, formula: '2N' }), { months: 2, amount: 16000 })
})

test('无效入参不给出误导性结果', () => {
  assert.equal(compensationMonths(new Date('2025-01-01'), new Date('2024-01-01')), null)
  assert.equal(calculateCompensation({
    start: '2024-01-01', end: '2025-01-01', monthlyWage: 0, formula: 'N',
  }), null)
})
