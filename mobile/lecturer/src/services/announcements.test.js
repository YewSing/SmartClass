import { test } from 'node:test'
import assert from 'node:assert/strict'
import { announcementForm } from './announcements.js'

test('announcement form: one-line title, trimmed message, both needed, length limits', () => {
  assert.deepEqual(announcementForm('Room\n change', 'x'), { body: { title: 'Room change', message: 'x' } })
  assert.match(announcementForm('', 'x').error, /title/)
  assert.match(announcementForm('t', '   ').error, /message/)
  assert.match(announcementForm('t'.repeat(201), 'x').error, /200/)
  assert.match(announcementForm('t', 'm'.repeat(1001)).error, /1000/)
})
