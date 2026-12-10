import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ruleLabel, dateParams, rangeQuery, shortDate, pct, ratePct, num, trendLabel, attendanceBars, participationBars,
  overviewStats, studentCells, sortStudents, followUpBadge, followUpBody, replaceAlert, rulesForm, rulesBody,
  defaultText, THRESHOLDS, NOTE_MAX, hitText,
} from './analytics.js'

const SETTINGS = {
  course_id: 7, min_attendance: 80, consecutive_absences: 3, declining_quizzes: 3, participation_drop: 0.5,
  recent_sessions: 2,
  enabled: { attendance_rate: true, consecutive_absences: true, declining_scores: true, participation_drop: true },
  defaults: { min_attendance: 80, consecutive_absences: 3, declining_quizzes: 3, participation_drop: 0.5,
    recent_sessions: 2 },
  overridden: [], updated_at: null, updated_by: null,
}

test('labels and numbers', () => {
  assert.equal(ruleLabel('attendance_rate'), 'Low attendance')
  assert.equal(ruleLabel('something_new'), 'something_new')
  assert.equal(shortDate('2026-10-05'), '5 Oct')
  assert.equal(shortDate('2026-12-01T09:00:00'), '1 Dec')
  assert.equal(shortDate(null), '—')
  assert.equal(pct(66.66), '66.7%')
  assert.equal(pct(75), '75%')
  assert.equal(pct(null), '—')
  assert.equal(ratePct(0.75), '75%')
  assert.equal(ratePct(null), '—')
  assert.equal(num(1.256, 2), '1.26')
  assert.equal(num(null), '—')
  assert.equal(trendLabel('down'), 'Declining')
  assert.equal(trendLabel(null), '—')
  assert.equal(hitText({ rule: 'attendance_rate', detail: '66.7% < 80%' }), 'Low attendance: 66.7% < 80%')
})

test('date ranges', () => {
  const thu = new Date(2026, 11, 10)            // Thursday 10 Dec 2026
  assert.deepEqual(dateParams('semester', thu), {})
  assert.deepEqual(dateParams('month', thu), { from: '2026-12-01', to: '2026-12-10' })
  assert.deepEqual(dateParams('week', thu), { from: '2026-12-07', to: '2026-12-10' })
  assert.equal(rangeQuery({}), '')
  assert.equal(rangeQuery({ from: '2026-12-01', to: '2026-12-10' }), '?from=2026-12-01&to=2026-12-10')
})

test('chart bars: attendance against 100%, participation against the busiest class, missing values flat', () => {
  const att = attendanceBars([
    { session_id: 1, date: '2026-11-02', rate: 100 }, { session_id: 2, date: '2026-11-09', rate: 66.7 },
    { session_id: 3, date: '2026-11-16', rate: null },
  ])
  assert.deepEqual(att.map(b => [b.key, b.label, b.text, b.height]),
    [['1', '2 Nov', '100%', 1], ['2', '9 Nov', '66.7%', 0.667], ['3', '16 Nov', '—', 0]])
  const part = participationBars([{ session_id: 1, date: '2026-11-02', per_student: 1.5 },
    { session_id: 2, date: '2026-11-09', per_student: 0.75 }])
  assert.deepEqual(part.map(b => [b.text, b.height]), [['1.5', 1], ['0.75', 0.5]])
  assert.deepEqual(participationBars([{ session_id: 1, date: null, per_student: 0 }]).map(b => b.height), [0])
  assert.deepEqual(attendanceBars(), [])
})

test('overview figures', () => {
  const stats = overviewStats({
    student_count: 4, at_risk_count: 3, attendance_trend: [{}, {}, {}, {}],
    graded_quizzes: [{ average: 75 }, { average: 50 }, { average: null }],
  })
  assert.deepEqual(stats.map(s => [s.key, s.value]),
    [['students', '4'], ['at-risk', '3'], ['sessions', '4'], ['quiz-average', '62.5%']])
  assert.equal(overviewStats({ student_count: 0, at_risk_count: 0 })[3].value, '—')
  assert.deepEqual(overviewStats(null), [])
})

test('student rows say "Not enough data" instead of a misleading figure, at-risk students first', () => {
  const row = { name: 'B', attendance_rate: 25, attendance_enough_data: true, participation_per_session: 1.5,
    participation_enough_data: false, graded_average: 33.3, graded_enough_data: false, games_played: 1,
    games_held: 2, at_risk: ['attendance_rate'] }
  assert.deepEqual(studentCells(row),
    { attendance: '25%', participation: 'Not enough data', graded: 'Not enough data', games: '1 / 2' })
  assert.equal(studentCells({ ...row, games_held: 0 }).games, '—')
  const sorted = sortStudents([{ name: 'Devi', at_risk: [] }, { name: 'Chong', at_risk: ['x'] },
    { name: 'Aina', at_risk: [] }, { name: 'Bala', at_risk: ['y'] }])
  assert.deepEqual(sorted.map(s => s.name), ['Bala', 'Chong', 'Aina', 'Devi'])
})

test('follow-up: badge, body and updating the list', () => {
  assert.deepEqual(followUpBadge({ state: 'active', follow_up: null }), { label: 'New', variant: 'red' })
  assert.deepEqual(followUpBadge({ state: 'active', follow_up: 'followed_up' }), { label: 'Followed up', variant: 'green' })
  assert.deepEqual(followUpBadge({ state: 'cleared', follow_up: 'acknowledged' }), { label: 'Cleared', variant: 'gray' })

  assert.deepEqual(followUpBody('acknowledged', '   '), { body: { status: 'acknowledged' } })
  assert.deepEqual(followUpBody('followed_up', ' Met after class '), { body: { status: 'followed_up', note: 'Met after class' } })
  assert.ok(followUpBody('maybe', '').error)
  assert.ok(followUpBody('dismissed', 'x'.repeat(NOTE_MAX + 1)).error)

  const list = { alert_count: 2, students: [
    { student_id: 1, alerts: [{ id: 10, follow_up: null }, { id: 11, follow_up: null }] },
    { student_id: 2, alerts: [{ id: 12, follow_up: null }] }] }
  const next = replaceAlert(list, { id: 11, student_id: 1, follow_up: 'dismissed' })
  assert.deepEqual(next.students[0].alerts.map(a => a.follow_up), [null, 'dismissed'])
  assert.equal(next.students[1], list.students[1])
  assert.equal(list.students[0].alerts[1].follow_up, null)        // not changed in place
})

test('threshold form: shows the values, sends only what changed, checks the limits', () => {
  const form = rulesForm(SETTINGS)
  assert.deepEqual(form.values, { min_attendance: '80', consecutive_absences: '3', declining_quizzes: '3',
    participation_drop: '50', recent_sessions: '2' })
  assert.equal(defaultText(THRESHOLDS[0], SETTINGS), 'Default 80%')
  assert.equal(defaultText(THRESHOLDS[3], SETTINGS), 'Default 50%')
  assert.equal(defaultText(THRESHOLDS[1], SETTINGS), 'Default 3')

  assert.deepEqual(rulesBody(form, SETTINGS), { body: null })
  const changed = { values: { ...form.values, min_attendance: '75', participation_drop: '40' },
    enabled: { ...form.enabled, declining_scores: false } }
  assert.deepEqual(rulesBody(changed, SETTINGS),
    { body: { min_attendance: 75, participation_drop: 0.4, enabled: { declining_scores: false } } })

  for (const [field, text] of [['min_attendance', '101'], ['min_attendance', ''], ['consecutive_absences', '2.5'],
    ['declining_quizzes', '1'], ['participation_drop', '100'], ['recent_sessions', 'abc']]) {
    const bad = { values: { ...form.values, [field]: text }, enabled: form.enabled }
    assert.ok(rulesBody(bad, SETTINGS).error, `${field}=${text}`)
  }
})
