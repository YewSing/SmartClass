import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ruleLabel, dateParams, rangeQuery, shortDate, pct, ratePct, num, trendLabel, attendanceBars, participationBars,
  overviewStats, studentCells, sortStudents, followUpBadge, followUpBody, replaceAlert, rulesForm, rulesBody,
  defaultText, THRESHOLDS, NOTE_MAX, hitText,
  parseYmd, makeRange, stepRange, canStep, isLatest, customRange, rangeParams, rangeLabel, csvSection, csvFilename,
  toneFor, density, attendanceSeries, participationSeries, oneClassText, attendanceSplit, overallAttendance,
  standingSplit, mostAbsent, quizBars, topicBars, topicList, quizSeries, newestFirst, kpis, trendBadge,
  runningAttendance, studentQuizSeries, studentParticipationSeries, studentKpis, studentTopics,
  EXPORT_CATEGORIES, defaultCategories, toggleCategory, toggleAll, allPicked, exportPlan, xlsxFilename,
} from './analytics.js'
import { bytesToBase64 } from './base64.js'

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

// ─── time range ───────────────────────────────────────────────────────────────

test('week and month ranges cover the whole period and step by one', () => {
  const thu = new Date(2026, 11, 10)            // Thursday 10 Dec 2026
  const week = makeRange('week', thu)
  assert.deepEqual(week, { kind: 'week', from: '2026-12-07', to: '2026-12-13' })
  assert.equal(rangeLabel(week), '7–13 Dec')
  const back = stepRange(week, -1)
  assert.deepEqual(back, { kind: 'week', from: '2026-11-30', to: '2026-12-06' })
  assert.equal(rangeLabel(back), '30 Nov – 6 Dec')
  assert.deepEqual(stepRange(back, 1), week)
  // across a new year
  const newYear = stepRange(stepRange(stepRange(week, 1), 1), 1)
  assert.deepEqual(newYear, { kind: 'week', from: '2026-12-28', to: '2027-01-03' })
  assert.equal(rangeLabel(newYear), '28 Dec 2026 – 3 Jan 2027')
  // a Monday and a Sunday stay in their own week
  assert.equal(makeRange('week', new Date(2026, 11, 7)).from, '2026-12-07')
  assert.equal(makeRange('week', new Date(2026, 11, 13)).from, '2026-12-07')

  const month = makeRange('month', thu)
  assert.deepEqual(month, { kind: 'month', from: '2026-12-01', to: '2026-12-31' })
  assert.equal(rangeLabel(month), 'December 2026')
  assert.deepEqual(stepRange(month, -1), { kind: 'month', from: '2026-11-01', to: '2026-11-30' })
  assert.deepEqual(stepRange(month, 1), { kind: 'month', from: '2027-01-01', to: '2027-01-31' })
  assert.deepEqual(stepRange(makeRange('month', new Date(2028, 0, 31)), 1), { kind: 'month', from: '2028-02-01', to: '2028-02-29' })

  assert.ok(isLatest(week, thu))
  assert.ok(!isLatest(back, thu))
  assert.ok(canStep(week) && canStep(month) && !canStep({ kind: 'semester' }) && !canStep({ kind: 'custom' }))
  assert.deepEqual(stepRange({ kind: 'semester' }, 1), { kind: 'semester' })
})

test('whole semester and custom ranges', () => {
  const sem = makeRange('semester')
  assert.deepEqual(rangeParams(sem), {})
  assert.equal(rangeLabel(sem), 'Whole semester')
  assert.deepEqual(rangeParams(makeRange('week', new Date(2026, 11, 10))), { from: '2026-12-07', to: '2026-12-13' })

  assert.deepEqual(customRange('2026-11-03', ' 2026-12-01 '), { range: { kind: 'custom', from: '2026-11-03', to: '2026-12-01' } })
  assert.equal(rangeLabel({ kind: 'custom', from: '2026-11-03', to: '2026-12-01' }), '3 Nov – 1 Dec')
  assert.equal(rangeLabel({ kind: 'custom', from: '2026-12-04', to: '2026-12-04' }), '4 Dec')
  assert.equal(customRange('2026-12-04', '2026-12-04').range.from, '2026-12-04')
  assert.ok(customRange('2026-12-05', '2026-12-04').error)
  assert.ok(customRange('2026-02-30', '2026-03-04').error)      // not a real date
  assert.ok(customRange('4/12/2026', '2026-12-04').error)
  assert.ok(customRange('', '').error)
  assert.equal(parseYmd('2026-13-01'), null)
  assert.equal(makeRange('custom', new Date(2026, 11, 10)).kind, 'custom')
})

test('section CSV names follow the server', () => {
  assert.equal(csvSection('overview'), 'everything')
  assert.equal(csvSection('risk'), 'at_risk')
  assert.equal(csvSection('settings'), null)
  assert.equal(csvFilename('E2E701', 'everything'), 'analytics_E2E701.csv')
  assert.equal(csvFilename('E2E701', 'attendance', { from: '2026-12-07', to: '2026-12-13' }),
    'analytics_E2E701_attendance_20261207_20261213.csv')
  assert.equal(csvFilename('WIA 2005/x', 'at_risk'), 'analytics_WIA2005x_at_risk.csv')
  assert.equal(csvFilename('E2E701', 'at_risk', { from: '2026-12-07', to: '2026-12-13' }), 'analytics_E2E701_at_risk.csv')
})

test('the Export sheet ticks the tab being viewed, Overview ticks All', () => {
  const all = ['students', 'attendance', 'participation', 'participation_details', 'quizzes', 'at_risk']
  assert.deepEqual(EXPORT_CATEGORIES.map(c => c.key), all)
  assert.deepEqual(defaultCategories('overview'), all)
  assert.deepEqual(defaultCategories('attendance'), ['attendance'])
  assert.deepEqual(defaultCategories('students'), ['students'])
  assert.deepEqual(defaultCategories('risk'), ['at_risk'])
  assert.deepEqual(defaultCategories('settings'), [])         // Thresholds has nothing to export
  assert.deepEqual(defaultCategories('nope'), [])
  // ticking keeps the sheet order; "All" ticks every one, or clears them when all are ticked
  assert.deepEqual(toggleCategory(['quizzes'], 'attendance'), ['attendance', 'quizzes'])
  assert.deepEqual(toggleCategory(['attendance', 'quizzes'], 'quizzes'), ['attendance'])
  assert.deepEqual(toggleAll(['quizzes']), all)
  assert.deepEqual(toggleAll(all), [])
  assert.equal(allPicked(all), true)
  assert.equal(allPicked(['quizzes']), false)
})

test('one category downloads its CSV, several one Excel file', () => {
  const week = { from: '2026-12-07', to: '2026-12-13' }
  assert.equal(exportPlan([], 'E2E701', week), null)
  assert.deepEqual(exportPlan(['attendance'], 'E2E701', week), {
    kind: 'csv', section: 'attendance', filename: 'analytics_E2E701_attendance_20261207_20261213.csv',
    button: 'Download Attendance CSV',
  })
  assert.equal(exportPlan(['at_risk'], 'E2E701', week).filename, 'analytics_E2E701_at_risk.csv')
  assert.equal(exportPlan(['students'], 'E2E701').button, 'Download Students summary CSV')
  assert.deepEqual(exportPlan(['quizzes', 'attendance'], 'E2E701', week), {
    kind: 'xlsx', sections: ['attendance', 'quizzes'], filename: 'analytics_E2E701_attendance-quizzes_20261207_20261213.xlsx',
    button: 'Download 2 categories (Excel)',
  })
  const all = exportPlan(defaultCategories('overview'), 'WIA 2005/x')
  assert.equal(all.filename, 'analytics_WIA2005x.xlsx')
  assert.equal(all.button, 'Download all (Excel)')
  assert.equal(xlsxFilename('E2E701', EXPORT_CATEGORIES.map(c => c.key), week), 'analytics_E2E701_20261207_20261213.xlsx')
})

test('bytes to base64 for saving the Excel file', () => {
  for (const text of ['', 'f', 'fo', 'foo', 'foob', 'fooba', 'foobar', 'PK\u0003\u0004 workbook']) {
    const bytes = new TextEncoder().encode(text)
    assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'))
    assert.equal(bytesToBase64(bytes.buffer), Buffer.from(bytes).toString('base64'))   // an ArrayBuffer too
  }
  const binary = Uint8Array.from({ length: 256 }, (_, i) => i)
  assert.equal(bytesToBase64(binary), Buffer.from(binary).toString('base64'))
})

// ─── chart data ───────────────────────────────────────────────────────────────

test('colours: green at or above, orange near, red below the threshold', () => {
  assert.equal(toneFor(95, 80), 'good')
  assert.equal(toneFor(90, 80), 'good')
  assert.equal(toneFor(85, 80), 'near')
  assert.equal(toneFor(80, 80), 'near')
  assert.equal(toneFor(79.9, 80), 'bad')
  assert.equal(toneFor(null, 80), 'none')
  assert.equal(toneFor(50, null), 'none')
})

test('attendance and participation lines, with the threshold and how much data there is', () => {
  const trend = [{ session_id: 1, date: '2026-11-02', rate: 100, per_student: 2 },
    { session_id: 2, date: '2026-11-09', rate: 75, per_student: 1 },
    { session_id: 3, date: '2026-11-16', rate: 50, per_student: 0 }]
  const att = attendanceSeries(trend, 80)
  assert.deepEqual(att.points.map(p => [p.label, p.text, p.tone]),
    [['2 Nov', '100%', 'good'], ['9 Nov', '75%', 'bad'], ['16 Nov', '50%', 'bad']])
  assert.equal(att.threshold, 80)
  assert.equal(att.thresholdText, 'Minimum 80%')
  const part = participationSeries(trend, 0.5)
  assert.equal(part.threshold, 0.5)                    // average 1.0, 50% below it
  assert.deepEqual(part.points.map(p => p.tone), ['good', 'good', 'bad'])
  assert.equal(part.max, 2)
  assert.equal(part.thresholdText, '50% below average (0.5)')

  assert.equal(density(att.points), 'many')
  const one = attendanceSeries([{ session_id: 4, date: '2026-12-01', rate: 0 }], 80)
  assert.equal(density(one.points), 'one')
  assert.equal(oneClassText('attendance', one.points[0]), '1 class so far: 0% attended')
  assert.equal(oneClassText('participation', participationSeries([{ session_id: 4, date: null, per_student: 0.5 }], 0.5).points[0]),
    '1 class so far: 0.5 contributions per student')
  assert.equal(density(attendanceSeries([], 80).points), 'none')
  assert.equal(density(attendanceSeries([{ session_id: 5, rate: null }], 80).points), 'none')
})

test('donuts: attendance split and student standing', () => {
  const trend = [{ present: 3, late: 0, excused: 0, absent: 1 }, { present: 2, late: 1, excused: 1, absent: 0 }]
  assert.deepEqual(attendanceSplit(trend).map(x => [x.key, x.value]),
    [['present', 5], ['late', 1], ['excused', 1], ['absent', 1]])
  assert.equal(overallAttendance(trend), 85.7)
  assert.equal(overallAttendance([]), null)

  const students = [
    { student_id: 1, at_risk: ['attendance_rate'], attendance_rate: 25, attendance_enough_data: true },
    { student_id: 2, at_risk: ['attendance_rate'], attendance_rate: 66.7, attendance_enough_data: true },  // no open alert
    { student_id: 3, at_risk: [], attendance_rate: 85, attendance_enough_data: true },                    // near 80%
    { student_id: 4, at_risk: [], attendance_rate: 100, attendance_enough_data: true },
    { student_id: 5, at_risk: [], attendance_rate: 0, attendance_enough_data: false },                    // too little data
  ]
  assert.deepEqual(standingSplit(students, [1], 80).map(x => [x.key, x.value]),
    [['on_track', 2], ['attention', 2], ['at_risk', 1]])
})

test('most absences, quiz averages with their range, weakest topics first', () => {
  const st = [{ name: 'A', absences: 1, consecutive_absences: 0 }, { name: 'B', absences: 3, consecutive_absences: 3 },
    { name: 'C', absences: 0, consecutive_absences: 0 }, { name: 'D', absences: 1, consecutive_absences: 1 }]
  assert.deepEqual(mostAbsent(st).map(s => s.name), ['B', 'D', 'A'])
  assert.equal(mostAbsent(st, 1).length, 1)

  const q = quizBars([{ quiz_id: 9, title: 'Quiz 1', date: '2026-11-20', average: 75, lowest: 33.3, highest: 100 },
    { quiz_id: 10, title: 'Quiz 2', date: '2026-11-27', average: 40, lowest: 0, highest: 80 },
    { quiz_id: 11, title: 'Quiz 3', date: '2026-12-01', average: null, lowest: null, highest: null }])
  assert.deepEqual(q.map(b => [b.label, b.text, b.low, b.high, b.tone]),
    [['Quiz 1', '75%', 33.3, 100, 'good'], ['Quiz 2', '40%', 0, 80, 'bad'], ['Quiz 3', '—', null, null, 'none']])

  const topics = [
    { quiz_type: 'graded', topic: 'Sorting', correct_rate: 0.75, enough_data: true, answered_count: 12, students: 4 },
    { quiz_type: 'graded', topic: 'Graphs', correct_rate: 0.3, enough_data: true, answered_count: 10, students: 4 },
    { quiz_type: 'graded', topic: 'Heaps', correct_rate: 0, enough_data: false, answered_count: 1, students: 1 },
    { quiz_type: 'game', topic: 'Sorting', correct_rate: 0.5, enough_data: true, answered_count: 8, students: 3 },
  ]
  const graded = topicBars(topics, 'graded')
  assert.deepEqual(graded.map(t => [t.label, t.text, t.tone]),
    [['Graphs', '30%', 'bad'], ['Sorting', '75%', 'good'], ['Heaps', '0%', 'none']])
  assert.deepEqual(topicBars(topics, 'game').map(t => t.label), ['Sorting'])
})

test('KPI cards: the At-risk card is the open-alert count and turns red above 0', () => {
  const d = { student_count: 4, at_risk_count: 0, attendance_trend: [{ present: 3, late: 0, excused: 0, absent: 1 }],
    graded_quizzes: [{ average: 75 }] }
  const cards = Object.fromEntries(kpis(d, 3, 80).map(k => [k.key, k]))
  assert.equal(cards['at-risk'].value, '3')                         // not the range's live count (0)
  assert.equal(cards['at-risk'].tone, 'bad')
  assert.equal(cards['at-risk'].tab, 'risk')
  assert.equal(cards['at-risk'].sub, 'students with open alerts')
  assert.equal(cards.attendance.value, '75%')
  assert.equal(cards.attendance.tone, 'bad')
  assert.equal(cards['quiz-average'].tone, 'good')
  assert.equal(cards.sessions.value, '1')
  assert.equal(Object.fromEntries(kpis(d, 0, 80).map(k => [k.key, k]))['at-risk'].tone, 'good')
  assert.equal(Object.fromEntries(kpis(d, null, 80).map(k => [k.key, k]))['at-risk'].value, '…')
  assert.deepEqual(kpis(null, 0), [])
})

test('topic list: weakest five with enough answers, the rest behind Show all, waiting ones counted', () => {
  const topics = [
    ...[0.9, 0.2, 0.6, 0.4, 0.8, 0.1, 0.7].map((r, i) => ({ quiz_type: 'graded', topic: `T${i}`, correct_rate: r,
      enough_data: true, answered_count: 10, students: 4 })),
    { quiz_type: 'graded', topic: 'New', correct_rate: 0, enough_data: false, answered_count: 1, students: 1 },
    { quiz_type: 'game', topic: 'G', correct_rate: 0.5, enough_data: true, answered_count: 8, students: 3 },
  ]
  const l = topicList(topics, 'graded')
  assert.deepEqual(l.shown.map(b => b.label), ['T5', 'T1', 'T3', 'T2', 'T6'])
  assert.equal(l.all.length, 7)
  assert.equal(l.more, 2)
  assert.equal(l.waiting, 1)
  assert.deepEqual(topicList(topics, 'game'), { shown: topicList(topics, 'game').all, all: topicList(topics, 'game').all, more: 0, waiting: 0 })
  assert.deepEqual(topicList([], 'graded'), { shown: [], all: [], more: 0, waiting: 0 })
})

test('quiz results over time: by date, pass mark dashed, games as percents', () => {
  const graded = quizSeries([{ quiz_id: 2, date: '2026-11-20', average: 40 }, { quiz_id: 1, date: '2026-11-06', average: 75 }])
  assert.deepEqual(graded.points.map(p => [p.key, p.value, p.tone]), [['1', 75, 'good'], ['2', 40, 'bad']])
  assert.equal(graded.threshold, 50)
  const games = quizSeries([{ quiz_id: 5, date: '2026-11-10', correct_rate: 0.62 }], 'game')
  assert.equal(games.points[0].value, 62)
})

test('long lists fold to the newest five', () => {
  assert.deepEqual(newestFirst([1, 2, 3, 4, 5, 6, 7]), { items: [7, 6, 5, 4, 3], more: 2 })
  assert.deepEqual(newestFirst([1, 2, 3], 5, true), { items: [3, 2, 1], more: 0 })
  assert.deepEqual(newestFirst(undefined), { items: [], more: 0 })
})

test('a trend has its own colour: declining red, improving green, steady blue', () => {
  assert.deepEqual(['down', 'up', 'flat'].map(t => [trendBadge(t).label, trendBadge(t).variant]),
    [['Declining', 'red'], ['Improving', 'green'], ['Steady', 'blue']])
  assert.equal(trendBadge(null), null)
})

test('one student: attendance after each class skips excused and counts late', () => {
  const marks = ['present', 'excused', 'absent', 'late'].map((status, i) => ({ session_id: i, date: `2026-11-0${i + 1}`, status }))
  const line = runningAttendance(marks, 80)
  assert.deepEqual(line.points.map(p => [p.key, p.value, p.tone]), [['0', 100, 'good'], ['2', 50, 'bad'], ['3', 66.7, 'bad']])
  assert.equal(line.threshold, 80)
  assert.equal(runningAttendance([], null).thresholdText, null)
})

test('one student: quiz line leaves out quizzes still being marked; participation counts per class', () => {
  const scores = [{ quiz_id: 1, date: '2026-11-01', percent: 80, complete: true }, { quiz_id: 2, date: '2026-11-08', percent: 10, complete: false },
    { quiz_id: 3, date: '2026-11-15', percent: 40, complete: true }]
  assert.deepEqual(studentQuizSeries(scores).points.map(p => [p.key, p.tone]), [['1', 'good'], ['3', 'bad']])
  const part = studentParticipationSeries([{ session_id: 1, date: '2026-11-01', participation: 3 }, { session_id: 2, date: '2026-11-08', participation: 0 }])
  assert.equal(part.max, 3)
  assert.deepEqual(part.points.map(p => p.tone), ['good', 'bad'])
})

test('one student: figures are coloured only with enough data; weakest topics first', () => {
  const ind = { attendance: { rate: 50, enough_data: true }, participation: { per_session: 1.256, enough_data: true },
    graded: { average: 30, enough_data: false } }
  assert.deepEqual(studentKpis(ind, 80).map(k => [k.key, k.value, k.tone]),
    [['rate', '50%', 'bad'], ['graded', '30%', 'none'], ['participation', '1.26', 'none']])
  const t = (topic, correct_rate, enough_data = true) => ({ topic, correct_rate, enough_data, correct_count: 1, answered_count: 4 })
  const v = studentTopics([t('A', 0.9), t('B', 0.2), t('C', 0, false)])
  assert.deepEqual(v.judged.map(x => x.label), ['B', 'A'])
  assert.equal(v.waiting, 1)
})
