import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeRange, stepRange, rangeParams, rangeLabel, rangeSearch, customRange, isLatest } from './range.js'

test('week, month and semester ranges', () => {
  const thu = new Date(2026, 11, 10)
  const week = makeRange('week', thu)
  assert.deepEqual(week, { kind: 'week', from: '2026-12-07', to: '2026-12-13' })
  assert.equal(rangeLabel(stepRange(week, -1)), '30 Nov – 6 Dec')
  assert.equal(rangeLabel(makeRange('month', thu)), 'December 2026')
  assert.equal(rangeLabel(makeRange('semester')), 'Whole semester')
  assert.deepEqual(rangeParams(makeRange('semester')), {})
  assert.equal(isLatest(week, thu), true)
  assert.equal(isLatest(stepRange(week, -1), thu), false)
})

test('custom range and query string', () => {
  assert.deepEqual(customRange('2026-11-03', '2026-12-01').range, { kind: 'custom', from: '2026-11-03', to: '2026-12-01' })
  assert.match(customRange('2026-12-02', '2026-12-01').error, /start date/)
  assert.equal(rangeSearch({ kind: 'custom', from: '2026-11-03', to: '2026-12-01' }), '?from=2026-11-03&to=2026-12-01')
  assert.equal(rangeSearch({ kind: 'semester' }), '')
})
