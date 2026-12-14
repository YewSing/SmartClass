import { test } from 'node:test'
import assert from 'node:assert/strict'
import { announcementForm, announcementCourses } from './announcements.js'

test('announcement form: one-line title, trimmed message, both needed, length limits', () => {
  assert.deepEqual(announcementForm('Room\n change', 'x'), { body: { title: 'Room change', message: 'x' } })
  assert.match(announcementForm('', 'x').error, /title/)
  assert.match(announcementForm('t', '   ').error, /message/)
  assert.match(announcementForm('t'.repeat(201), 'x').error, /200/)
  assert.match(announcementForm('t', 'm'.repeat(1001)).error, /1000/)
})

test('the course picker lists each course once', () => {
  const classes = [{ id: 1, course_id: 9, code: 'WIF3005', name: 'SE', type: 'LECTURE' },
    { id: 2, course_id: 9, code: 'WIF3005', name: 'SE', type: 'TUTORIAL' }, { id: 3, course_id: 4, code: 'WIA2001', name: 'DB' }]
  assert.deepEqual(announcementCourses(classes), [{ value: 4, label: 'WIA2001 — DB' }, { value: 9, label: 'WIF3005 — SE' }])
  assert.deepEqual(announcementCourses(null), [])
})
