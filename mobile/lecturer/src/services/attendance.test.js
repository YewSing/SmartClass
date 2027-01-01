import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  statusLabel, statusBadge, overrideReasonError, cleanReason, rosterStatus, groupRoster, countStatuses,
  hhmm, timeRange, dayMonth, minutesBetween, timeRangeError, weeklyScheduleError, WEEK_DAYS, timeOptions,
  sessionStateLabel, syncInfo, moodleValueLabel, canTakeMoodle, OVERRIDE_REASON_MAX, STATUSES,
  sessionMinutes, sessionCourses, filterSessions, sessionRate, sessionsByCourse, dateLabel, sessionCounts, followsLive, flagAlertText, upsertFlag, cropText,
} from './attendance.js'

test('all four statuses have a label and a colour; no record shows "Not yet"', () => {
  assert.deepEqual(STATUSES.map(statusLabel), ['Present', 'Late', 'Excused', 'Absent'])
  assert.deepEqual(STATUSES.map(statusBadge), ['green', 'orange', 'blue', 'red'])
  assert.equal(statusLabel('not_recorded'), 'Not yet')
})

test('the override reason is optional, trimmed and at most 500 characters', () => {
  assert.equal(overrideReasonError(''), null)
  assert.equal(overrideReasonError(undefined), null)
  assert.equal(overrideReasonError(`  ${'x'.repeat(OVERRIDE_REASON_MAX)}  `), null)
  assert.match(overrideReasonError('x'.repeat(OVERRIDE_REASON_MAX + 1)), /under 500/)
  assert.equal(cleanReason('   '), null)
  assert.equal(cleanReason(' Medical certificate '), 'Medical certificate')
})

test('no record yet is "not yet" while open and absent once closed', () => {
  assert.equal(rosterStatus('not_recorded', true), 'not_recorded')
  assert.equal(rosterStatus('not_recorded', false), 'absent')
  assert.equal(rosterStatus('late', true), 'late')
})

test('late students are listed in their own section first', () => {
  const roster = [
    { id: 'a', status: 'present' }, { id: 'b', status: 'late' }, { id: 'c', status: 'not_recorded' },
    { id: 'd', status: 'late' },
  ]
  const sections = groupRoster(roster)
  assert.deepEqual(sections.map(s => s.key), ['late', 'rest'])
  assert.deepEqual(sections[0].data.map(s => s.id), ['b', 'd'])
  assert.equal(sections[0].title, 'Late (2)')
  assert.deepEqual(sections[1].data.map(s => s.id), ['a', 'c'])
  assert.equal(groupRoster([{ id: 'a', status: 'present' }])[0].title, null)
  assert.deepEqual(groupRoster([]), [])
  assert.deepEqual(countStatuses(roster), { present: 1, late: 2, excused: 0, absent: 0, not_recorded: 1 })
})

test('server times are Malaysia time and read without the phone zone', () => {
  assert.equal(hhmm('2026-11-16T08:05:00'), '08:05')
  assert.equal(hhmm('2026-11-16T23:59:59.123'), '23:59')
  assert.equal(hhmm(null), '')
  assert.deepEqual(dayMonth('2026-11-16T08:05:00'), { day: 16, month: 'Nov' })
  assert.equal(minutesBetween('2026-11-16T08:00:00', '2026-11-16T09:45:00'), 105)
  assert.equal(minutesBetween('2026-11-16T23:30:00', '2026-11-17T00:15:00'), 45)
  assert.equal(minutesBetween(null, '2026-11-16T09:45:00'), null)
  assert.equal(timeRange('2026-11-16T08:00:00', '2026-11-16T10:00:00'), '08:00–10:00')
  assert.equal(timeRange('2026-11-16T13:09:00', '2026-11-17T13:08:00'), '13:09–13:08 (next day)')
  assert.equal(timeRange(null, '2026-11-16T10:00:00'), '')
})

test('a start and end need two 24-hour times in order', () => {
  assert.equal(timeRangeError('08:00', '10:00'), null)
  assert.match(timeRangeError('8:00', '10:00'), /24-hour/)
  assert.match(timeRangeError('10:00', '10:00'), /after the start/)
  assert.match(timeRangeError('11:00', '10:00'), /after the start/)
})

test('the weekly schedule needs a day, a start and an end', () => {
  assert.equal(weeklyScheduleError({ day: 'Mon', start: '08:00', end: '10:00' }), null)
  assert.match(weeklyScheduleError({ day: null, start: '', end: '' }), /Pick a day, a start and an end/)
  assert.match(weeklyScheduleError({ day: 'Mon', start: '08:00', end: '' }), /Pick a day, a start and an end/)
  assert.match(weeklyScheduleError({ day: 'Mon', start: '10:00', end: '08:00' }), /after the start/)
})

test('session states read as words', () => {
  assert.equal(sessionStateLabel('needs_confirmation'), 'Confirm if held')
  assert.equal(sessionStateLabel('open'), 'Open now')
  assert.equal(sessionStateLabel('cancelled'), 'Not held')
})

test('sync status: none before closing, retry offered unless synced', () => {
  assert.equal(syncInfo({ moodle_sync_status: null }), null)
  const synced = syncInfo({ moodle_sync_status: 'synced', moodle_synced_at: '2026-11-16T10:01:00' })
  assert.equal(synced.label, 'Synced to SPeCTRUM')
  assert.equal(synced.canRetry, false)
  assert.equal(synced.detail, null)
  const failed = syncInfo({
    moodle_sync_status: 'failed', moodle_sync_error: 'Moodle unreachable', moodle_sync_next_at: '2026-11-16T10:05:00',
  })
  assert.equal(failed.canRetry, true)
  assert.equal(failed.detail, 'Moodle unreachable · Tries again at 10:05')
  assert.equal(syncInfo({ moodle_sync_status: 'pending' }).canRetry, true)
  assert.equal(syncInfo({ moodle_sync_status: 'conflict' }).badge, 'orange')
})

test("a conflict shows Moodle's value; only one of the four statuses can be taken", () => {
  assert.equal(moodleValueLabel('none'), 'No mark')
  assert.equal(moodleValueLabel('other'), 'Another status')
  assert.equal(moodleValueLabel('excused'), 'Excused')
  assert.equal(canTakeMoodle({ moodle_status: 'late' }), true)
  assert.equal(canTakeMoodle({ moodle_status: 'none' }), false)
  assert.equal(canTakeMoodle({ moodle_status: 'other' }), false)
})

test('Home shows the same five counts as the live roster (T38b)', () => {
  // 6 enrolled: 2 present, 1 late, 0 excused, 1 overridden absent, 2 not recorded yet.
  // The API's `absent` counts everyone not attended (3); `not_recorded` (2) splits it.
  const session = { present: 2, late: 1, excused: 0, absent: 3, not_recorded: 2, unid: 4 }
  const roster = ['present', 'present', 'late', 'absent', 'not_recorded', 'not_recorded'].map(status => ({ status }))
  assert.deepEqual(sessionCounts(session), countStatuses(roster))
  assert.deepEqual(sessionCounts({ present: 1, absent: 2 }), { present: 1, late: 0, excused: 0, absent: 2, not_recorded: 0 })
  assert.deepEqual(sessionCounts({ present: 2, absent: 5, not_recorded: 3 }), { present: 2, late: 0, excused: 0, absent: 2, not_recorded: 3 })
  assert.deepEqual(sessionCounts(null), { present: 0, late: 0, excused: 0, absent: 0, not_recorded: 0 })
})

test('live updates follow a session until SPeCTRUM has it (T38b)', () => {
  assert.equal(followsLive({ open: true, moodle_sync_status: null }), true)
  assert.equal(followsLive({ open: false, moodle_sync_status: 'pending' }), true)
  assert.equal(followsLive({ open: false, moodle_sync_status: 'failed' }), true)
  assert.equal(followsLive({ open: false, moodle_sync_status: 'synced' }), false)
  assert.equal(followsLive({ open: false, moodle_sync_status: 'conflict' }), false)
  assert.equal(followsLive({ open: false, moodle_sync_status: null }), false)
  assert.equal(followsLive(null), false)
})

test('the schedule editor offers weekdays only and half-hour times after the start', () => {
  assert.deepEqual(WEEK_DAYS, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  assert.match(weeklyScheduleError({ day: 'Sat', start: '08:00', end: '10:00' }), /Monday to Friday\. Pick a weekday/)
  const all = timeOptions()
  assert.equal(all[0], '07:00')
  assert.equal(all[all.length - 1], '22:00')
  assert.ok(all.includes('08:30'))
  assert.equal(all.length, 31)
  assert.deepEqual(timeOptions('21:00'), ['21:30', '22:00'])
  assert.deepEqual(timeOptions('22:00'), [])
})

test('a synced session asks nothing of the lecturer: students with no SPeCTRUM account are not mentioned', () => {
  const info = syncInfo({ moodle_sync_status: 'synced', moodle_synced_at: '2026-11-16T10:01:00',
    moodle_sync_error: '2 student(s) have no Moodle account and were not sent' })
  assert.equal(info.label, 'Synced to SPeCTRUM')
  assert.equal(info.detail, null)
  assert.equal(info.canRetry, false)
})

// ─── Flags (FR-314, FR-315, FR-407) ──────────────────────────────────────────

const flag = (id, status, flaggedAt) => ({
  id, status, flagged_at: flaggedAt, name: `Student ${id}`, matric_no: `M${id}`,
})

test("the flag toast names the student and is lowercase (the card title differs)", () => {
  assert.equal(flagAlertText({ name: 'Aina Rahman', matric_no: '17234567' }),
    "Aina Rahman (17234567) says they're here but wasn't recognised")
})

test('a flag is replaced by id or prepended, pending first and newest first', () => {
  const resolved = flag(2, 'confirmed', '2026-11-13T10:20:00')
  const olderPending = flag(1, 'pending', '2026-11-13T10:10:00')
  const newerPending = flag(3, 'pending', '2026-11-13T10:15:00')

  let list = upsertFlag([], resolved)
  assert.deepEqual(list.map(f => f.id), [2])

  list = upsertFlag(list, olderPending)
  list = upsertFlag(list, newerPending)
  assert.deepEqual(list.map(f => f.id), [3, 1, 2])

  // Same id: replaced in place, no duplicate
  list = upsertFlag(list, { ...olderPending, status: 'rejected', reject_reason: 'Not in the room' })
  assert.deepEqual(list.map(f => f.id), [3, 2, 1])
  assert.equal(list.find(f => f.id === 1).status, 'rejected')
})

test('the crop note gives the similarity, or says there is none', () => {
  assert.equal(cropText({ closest_crop: { id: 4, similarity: 0.623 } }),
    'Closest unrecognised face · 62% similar')
  assert.equal(cropText({ closest_crop: null }),
    'No unrecognised face from the camera for this student')
  assert.equal(cropText({}),
    'No unrecognised face from the camera for this student')
})

test('a class closed days late still shows its own length', () => {
  const opened_at = '2026-12-21T17:52:00'
  assert.equal(sessionMinutes({ opened_at, ends_at: '2026-12-21T18:52:00', closed_at: '2026-12-31T12:38:00' }), 60)
  // ended early: the close counts, not the planned end
  assert.equal(sessionMinutes({ opened_at, ends_at: '2026-12-21T18:52:00', closed_at: '2026-12-21T18:22:00' }), 30)
  assert.equal(sessionMinutes({ opened_at, ends_at: null, closed_at: '2026-12-21T18:22:00' }), 30)
  assert.equal(sessionMinutes({ opened_at, ends_at: '2026-12-21T18:52:00', closed_at: null }), null)
  assert.equal(sessionMinutes({ opened_at: null, closed_at: '2026-12-21T18:22:00' }), null)
})

test('sessions filter by course and by dates, both days included', () => {
  const list = [
    { id: 1, class_code: 'WIA2001', date: '2026-12-29' },
    { id: 2, class_code: 'WIA0000', date: '2026-12-23', status: 'cancelled' },
    { id: 3, class_code: 'WIA2001', date: '2026-12-15' },
  ]
  const ids = (f) => filterSessions(list, f).map(s => s.id)
  assert.deepEqual(sessionCourses(list), ['All', 'WIA0000', 'WIA2001'])
  assert.deepEqual(sessionCourses([]), ['All'])
  assert.deepEqual(ids(), [1, 2, 3])
  assert.deepEqual(ids({ course: 'WIA2001' }), [1, 3])
  assert.deepEqual(ids({ from: '2026-12-23' }), [1, 2])
  assert.deepEqual(ids({ to: '2026-12-23' }), [2, 3])
  assert.deepEqual(ids({ course: 'WIA2001', from: '2026-12-15', to: '2026-12-15' }), [3])
})

test('dates in the wrong order hide nothing', () => {
  const list = [{ id: 1, class_code: 'A', date: '2026-12-29' }]
  assert.equal(filterSessions(list, { from: '2026-12-02', to: '2026-12-01' }).length, 1)
})

// ─── The sessions list, one card per course ───────────────────────────────────

test("a class's rate: late counts, excused is left out, and only once the class is closed", () => {
  assert.equal(sessionRate({ status: 'closed', present: 1, absent: 10 }), '9.1%')
  assert.equal(sessionRate({ status: 'closed', present: 5, late: 1, excused: 2, absent: 2 }), '75%')
  assert.equal(sessionRate({ status: 'closed', present: 0, absent: 7 }), '0%')
  assert.equal(sessionRate({ status: 'closed', excused: 3, present: 0, absent: 0 }), null)
  for (const status of ['open', 'needs_confirmation', 'cancelled']) {
    assert.equal(sessionRate({ status, present: 4, absent: 4 }), null)
  }
})

test('sessions are grouped by course, in code order, and named by their class', () => {
  const classes = [
    { id: 1, code: 'WIF3004', name: 'Design', type: 'TUTORIAL', label: 'Tutorial 2' },
    { id: 2, code: 'WIA2001', name: 'DB', type: 'LECTURE' },
  ]
  const s = (id, class_id, class_code, class_name) =>
    ({ id, class_id, class_code, class_name, date: '2026-12-31', time: '22:37', status: 'closed', present: 4, absent: 3 })
  const cards = sessionsByCourse(
    [s(3, 1, 'WIF3004', 'Design — Tutorial 2'), s(2, 2, 'WIA2001', 'DB'), s(1, 9, 'WIA2001', 'DB')], classes)
  assert.deepEqual(cards.map(c => [c.code, c.name, c.sessions.map(x => x.id)]),
    [['WIA2001', 'DB', [2, 1]], ['WIF3004', 'Design', [3]]])
  assert.deepEqual(cards[0].sessions.map(x => x.title), ['Lecture', 'Class'])   // 9: a class no longer taught
  assert.equal(cards[1].sessions[0].title, 'Tutorial 2')
  assert.equal(cards[1].sessions[0].when, 'Thu, 22:37')
  assert.equal(cards[1].sessions[0].rate, '57.1%')
  assert.equal(sessionsByCourse([s(1, 9, 'WIA2001', 'DB')])[0].name, 'DB')   // before the classes have loaded
})

test('a date reads as weekday, day and month', () => {
  assert.equal(dateLabel('2026-12-31'), 'Thu 31 Dec')
  assert.equal(dateLabel(null), '')
})
