import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeRange, stepRange, rangeParams, rangeLabel, rangeSearch, customRange, isLatest, dateFilterError, inDates, monthGrid, shownDate } from './range.js'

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

test('the date filter includes both days; dates that make no sense hide nothing', () => {
  assert.equal(dateFilterError('', ''), null)
  assert.equal(dateFilterError('2026-12-01', ''), null)
  assert.equal(dateFilterError('2026-12-01', '2026-12-01'), null)
  assert.match(dateFilterError('2026-12-02', '2026-12-01'), /must not be after/)
  assert.match(dateFilterError('2026-12-', ''), /YYYY-MM-DD/)
  assert.equal(inDates('2026-12-15', '', ''), true)
  assert.equal(inDates('2026-12-15', '2026-12-15', '2026-12-15'), true)
  assert.equal(inDates('2026-12-14', '2026-12-15', ''), false)
  assert.equal(inDates('2026-12-16', '', '2026-12-15'), false)
  assert.equal(inDates('2026-12-16', '2026-12-02', '2026-12-01'), true)
})

test('the calendar month starts on Monday and knows its length', () => {
  const dec = monthGrid(2026, 12)   // 1 December 2026 is a Tuesday
  assert.equal(dec.label, 'December 2026')
  assert.deepEqual(dec.cells.slice(0, 3), [null, '2026-12-01', '2026-12-02'])
  assert.equal(dec.cells.at(-1), '2026-12-31')
  assert.equal(monthGrid(2028, 2).cells.at(-1), '2028-02-29')
  assert.equal(shownDate('2026-12-07'), '07/12/2026')
})
