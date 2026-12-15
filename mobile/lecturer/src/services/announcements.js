// Lecturer announcements (FR-217): the form's checks, the same as the server's. No React here, so it runs
// under `npm test`.

export const ANNOUNCEMENT_TITLE_MAX = 200
export const ANNOUNCEMENT_MESSAGE_MAX = 1000

// { body: { title, message } } ready to send, or { error }
export function announcementForm(title, message) {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim()
  const m = String(message ?? '').trim()
  if (!t) return { error: 'Write a title.' }
  if (!m) return { error: 'Write a message.' }
  if (t.length > ANNOUNCEMENT_TITLE_MAX) return { error: `The title is longer than ${ANNOUNCEMENT_TITLE_MAX} characters.` }
  if (m.length > ANNOUNCEMENT_MESSAGE_MAX) return { error: `The message is longer than ${ANNOUNCEMENT_MESSAGE_MAX} characters.` }
  return { body: { title: t, message: m } }
}

// The lecturer's courses for the course picker, one per course: [{ value: course id, label }]
export function announcementCourses(classes) {
  const seen = new Map()
  for (const c of classes ?? []) {
    if (c.course_id != null && !seen.has(c.course_id)) seen.set(c.course_id, `${c.code} — ${c.name}`)
  }
  return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))
}
