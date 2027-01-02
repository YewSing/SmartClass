import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NOT_ENOUGH, coursesFromClasses, pickCourse, percentText, rateText, toneFor, dayLabel,
  attendanceView, engagementView, gradedView, gameView, masteryView, masteryGroups, insightsView, newestFirst,
  attendanceSeries, scoreSeries, scoreFigures, activitySeries, classesToTarget, nextSteps,
} from './insights.js'

const ATT = {
  present: 2, late: 1, excused: 1, absent: 1, counted_sessions: 4, rate: 75, absences: 1,
  consecutive_absences: 1, longest_absences: 1, last_attended: '2026-12-01', enough_data: true,
}
const ENG = {
  sessions: 4, polls_answered: 3, questions: 1, reactions: 2, quick_answers: 1, upvotes: 4, confusion: 1,
  participation: 6, per_session: 1.5, by_session: [], enough_data: true,
}
const GRADED = {
  scores: [
    { quiz_id: 1, quiz_title: 'Quiz 1', date: '2026-11-03', percent: 90, complete: true },
    { quiz_id: 2, quiz_title: 'Quiz 2', date: '2026-11-10', percent: 70, complete: true },
    { quiz_id: 3, quiz_title: 'Quiz 3', date: '2026-11-17', percent: 40, complete: true },
    { quiz_id: 4, quiz_title: 'Quiz 4', date: '2026-11-24', percent: 0, complete: false },
  ],
  quizzes: 3, average: 66.7, latest: 40, trend: 'down', declining_run: 3, enough_data: true,
}
const GAMES = { games_held: 3, games_played: 2, participation_rate: 0.67, questions_answered: 10,
                correct_count: 7, correct_rate: 0.7, enough_data: true }

test('courses come once each from /classes, by code', () => {
  const list = coursesFromClasses([
    { id: 9, course_id: 2, course_code: 'WIA2', course_name: 'B', type: 'LECTURE' },
    { id: 10, course_id: 1, course_code: 'WIA1', course_name: 'A', type: 'LECTURE' },
    { id: 11, course_id: 2, course_code: 'WIA2', course_name: 'B', type: 'TUTORIAL' },
  ])
  assert.deepEqual(list, [{ id: 1, code: 'WIA1', name: 'A' }, { id: 2, code: 'WIA2', name: 'B' }])
  assert.deepEqual(coursesFromClasses(null), [])
})

test('pickCourse keeps the wanted course, else the first, else null', () => {
  const list = [{ id: 1 }, { id: 2 }]
  assert.equal(pickCourse(list, 2).id, 2)
  assert.equal(pickCourse(list, 99).id, 1)
  assert.equal(pickCourse([], 1), null)
})

test('percent and rate text', () => {
  assert.equal(percentText(66.666, 1), '66.7%')
  assert.equal(percentText(100, 1), '100%')
  assert.equal(percentText(null), '—')
  assert.equal(rateText(0.7), '70%')
  assert.equal(rateText(null), '—')
})

test('tone thresholds', () => {
  assert.equal(toneFor(80), 'green')
  assert.equal(toneFor(79.9), 'orange')
  assert.equal(toneFor(50), 'orange')
  assert.equal(toneFor(49), 'red')
  assert.equal(toneFor(null), 'gray')
})

test('dayLabel reads the calendar day', () => {
  assert.equal(dayLabel('2026-12-03'), '3 Dec')
  assert.equal(dayLabel(null), '—')
})

test('attendance with enough data shows the rate, counts and sessions', () => {
  const v = attendanceView(ATT, [
    { session_id: 5, date: '2026-12-01', class_type: 'LECTURE', status: 'late' },
    { session_id: 6, date: '2026-12-08', class_type: 'LECTURE', status: 'excused' },
  ])
  assert.equal(v.enough, true)
  assert.equal(v.figure, '75%')
  assert.equal(v.tone, 'orange')
  assert.equal(v.note, 'Attended 3 classes of 4')
  assert.deepEqual(v.counts.map(c => c.value), [2, 1, 1, 1])
  assert.equal(v.streak, null)
  assert.deepEqual(v.sessions.map(s => [s.date, s.label]), [['1 Dec', 'Late'], ['8 Dec', 'Excused']])
})

test('attendance below the minimum shows "not enough data" but keeps the counts', () => {
  const v = attendanceView({ ...ATT, present: 1, late: 0, excused: 0, absent: 1, counted_sessions: 2,
                             rate: 50, enough_data: false })
  assert.equal(v.enough, false)
  assert.equal(v.figure, NOT_ENOUGH)
  assert.equal(v.tone, 'gray')
  assert.match(v.note, /2 classes so far/)
  assert.deepEqual(v.counts.map(c => c.value), [1, 0, 0, 1])
})

test('two or more absences in a row are called out', () => {
  assert.equal(attendanceView({ ...ATT, consecutive_absences: 3 }).streak,
               'Missed the last 3 classes in a row')
})

test('engagement: per-class average with enough data, counts always', () => {
  const v = engagementView(ENG)
  assert.equal(v.figure, '1.5')
  assert.match(v.note, /over 4 classes/)
  assert.deepEqual(v.counts.map(c => c.value), [3, 1, 2, 1, 4, 1])
  const few = engagementView({ ...ENG, sessions: 1, enough_data: false })
  assert.equal(few.figure, NOT_ENOUGH)
  assert.match(few.note, /1 class so far/)
})

test('graded quizzes: average, trend, and pending scores shown as being marked', () => {
  const v = gradedView(GRADED)
  assert.equal(v.figure, '66.7%')
  assert.equal(v.trend.label, 'Dropping')
  assert.deepEqual(v.scores.map(s => s.score), ['90%', '70%', '40%', 'Being marked'])
  assert.equal(v.scores[3].tone, 'gray')
})

test('graded quizzes below the minimum, and none at all', () => {
  const one = gradedView({ ...GRADED, scores: GRADED.scores.slice(0, 1), quizzes: 1, enough_data: false })
  assert.equal(one.figure, NOT_ENOUGH)
  assert.equal(one.trend, null)
  assert.match(one.note, /1 released result so far/)
  assert.equal(one.scores.length, 1)
  const none = gradedView({ scores: [], quizzes: 0, average: null, latest: null, trend: null,
                            declining_run: 0, enough_data: false })
  assert.equal(none.note, 'No released graded quiz results yet.')
})

test('games played and correct rate', () => {
  const v = gameView(GAMES)
  assert.equal(v.figure, '2 of 3')
  assert.equal(v.correct, '70% correct (7 of 10)')
  const none = gameView({ games_held: 0, games_played: 0, participation_rate: null, questions_answered: 0,
                          correct_count: 0, correct_rate: null, enough_data: false })
  assert.equal(none.figure, NOT_ENOUGH)
  assert.equal(none.note, 'No class games yet.')
  assert.equal(none.correct, null)
})

test('topic mastery: weakest first, not-enough topics last, untitled topic named', () => {
  const rows = masteryView([
    { quiz_type: 'graded', topic: 'Trees', question_count: 4, answered_count: 4, correct_count: 3,
      pending_count: 0, correct_rate: 0.75, enough_data: true },
    { quiz_type: 'graded', topic: 'Sorting', question_count: 3, answered_count: 3, correct_count: 1,
      pending_count: 0, correct_rate: 0.3333, enough_data: true },
    { quiz_type: 'graded', topic: null, question_count: 2, answered_count: 2, correct_count: 2,
      pending_count: 0, correct_rate: 1, enough_data: false },
  ])
  assert.deepEqual(rows.map(r => r.topic), ['Sorting', 'Trees', 'Other questions'])
  assert.deepEqual(rows.map(r => r.figure), ['33%', '75%', NOT_ENOUGH])
  assert.deepEqual(rows.map(r => r.tone), ['red', 'orange', 'gray'])
  assert.equal(rows[0].note, '1 of 3 questions right')
})

test('insightsView keeps graded and game mastery apart', () => {
  const v = insightsView({
    course_id: 3, course_code: 'WIA3', course_name: 'C', attendance: ATT, attendance_by_session: [],
    engagement: ENG, graded: GRADED, games: GAMES,
    topic_mastery: {
      graded: [{ quiz_type: 'graded', topic: 'Sorting', question_count: 3, answered_count: 3, correct_count: 3,
                 pending_count: 0, correct_rate: 1, enough_data: true }],
      game: [],
    },
  })
  assert.equal(v.course.code, 'WIA3')
  assert.equal(v.mastery.graded.all.length, 1)
  assert.equal(v.mastery.game.all.length, 0)
  assert.equal(insightsView(null), null)
})

test('mastery groups: one list up to three topics, else the weakest and strongest three; waiting ones counted', () => {
  const row = (topic, percent, enough = true) => ({ key: topic, topic, percent, enough })
  const few = masteryGroups([row('A', 20), row('B', 70), row('C', null, false)])
  assert.deepEqual(few.all.map(r => r.topic), ['A', 'B'])
  assert.equal(few.waiting, 1)
  const many = masteryGroups(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((t, i) => row(t, i * 10)))
  assert.deepEqual(many.weak.map(r => r.topic), ['A', 'B', 'C'])
  assert.deepEqual(many.strong.map(r => r.topic), ['G', 'F', 'E'])
  const four = masteryGroups(['A', 'B', 'C', 'D'].map((t, i) => row(t, i * 10)))
  assert.deepEqual([four.weak.length, four.strong.map(r => r.topic)], [3, ['D']])
  assert.deepEqual(masteryGroups(null), { all: [], weak: [], strong: [], waiting: 0 })
})

test('long lists fold to the newest few, newest first', () => {
  assert.deepEqual(newestFirst([1, 2, 3, 4, 5, 6, 7], 5), { items: [7, 6, 5, 4, 3], more: 2 })
  assert.deepEqual(newestFirst([1, 2, 3, 4, 5, 6, 7], 5, true), { items: [7, 6, 5, 4, 3, 2, 1], more: 2 })
  assert.deepEqual(newestFirst([1, 2], 3), { items: [2, 1], more: 0 })
  assert.deepEqual(newestFirst(null, 3), { items: [], more: 0 })
})

test('attendance over time leaves out excused classes', () => {
  const s = attendanceSeries([
    { session_id: 1, date: '2026-12-01', status: 'present' }, { session_id: 2, date: '2026-12-02', status: 'excused' },
    { session_id: 3, date: '2026-12-03', status: 'absent' }, { session_id: 4, date: '2026-12-04', status: 'late' },
  ])
  assert.deepEqual(s.points.map(p => [p.label, p.text, p.tone]), [
    ['1 Dec', '100%', 'green'], ['3 Dec', '50%', 'orange'], ['4 Dec', '67%', 'orange']])
  assert.equal(s.target, 80)
  assert.deepEqual(attendanceSeries(null).points, [])
})

test('quiz scores over time: only fully marked ones, with latest, best and change', () => {
  assert.deepEqual(scoreSeries(GRADED.scores).points.map(p => p.value), [90, 70, 40])
  assert.deepEqual(scoreFigures(GRADED.scores).map(f => [f.key, f.value, f.tone]),
    [['latest', '40%', 'red'], ['best', '90%', 'green'], ['change', '-30', 'red']])
  assert.deepEqual(scoreFigures(GRADED.scores.slice(0, 1)).map(f => f.key), ['latest', 'best'])
  assert.equal(scoreFigures(GRADED.scores.slice(3)), null)
})

test('actions per class: a scale with a whole middle', () => {
  const series = (...n) => activitySeries(n.map((participation, i) => ({ session_id: i, date: '2026-12-01', participation })))
  assert.equal(series(0, 5).max, 6)
  assert.equal(series(0, 0).max, 2)
  assert.equal(activitySeries(undefined).points.length, 0)
})

test('classes needed to reach the attendance target', () => {
  assert.equal(classesToTarget({ present: 2, late: 1, counted_sessions: 4 }), 1)      // 4 of 5
  assert.equal(classesToTarget({ present: 1, late: 0, counted_sessions: 4 }), 11)     // 12 of 15
  assert.equal(classesToTarget({ present: 4, late: 0, counted_sessions: 5 }), 0)
  assert.equal(classesToTarget(null), 0)
})

test('what to do next: attendance target, weakest topic', () => {
  const topic = (name, rate, enough = true) => ({ quiz_type: 'graded', topic: name, correct_rate: rate, enough_data: enough,
    question_count: 5, correct_count: 1, pending_count: 0 })
  const ins = { attendance: ATT, topic_mastery: {
    graded: [topic('Trees', 0.6), topic('Heaps', 0.4), topic('Few', 0, false), topic(null, 0.1)], game: [] } }
  assert.deepEqual(nextSteps(ins).map(x => x.text), [
    'Attend the next class to reach 80% attendance', 'Practise Heaps (40% right)'])
  assert.deepEqual(nextSteps(ins, false).map(x => x.key), ['topic'])        // part of the semester only
  assert.equal(nextSteps({ attendance: { ...ATT, present: 1, late: 0, counted_sessions: 9 } })[0].text,
    'Attend every class from now: you are well below 80%')
  assert.deepEqual(nextSteps({ attendance: { ...ATT, present: 9, counted_sessions: 10, consecutive_absences: 0 } }), [])
})
