import {
  apiCall, apiCallRaw, getToken, getRefreshToken, setToken, clearToken, setRefreshToken, clearRefreshToken, BASE,
} from './client'
import { registerPush, unregisterPush } from './pushRegistration'
import { pushEnv } from './pushDevice'
import { saveCsv } from './saveCsv'
import { saveXlsx } from './saveXlsx'
import { savePdf } from './savePdf'
import { dayMonth, hhmm, sessionMinutes, rosterStatus, cleanReason } from './attendance'
import { rangeQuery } from './analytics'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initials(name = '') {
  return name.split(' ').map(p => p[0]).join('').substring(0, 2).toUpperCase()
}

// Times come as Malaysia time without a zone, so they are read as written (see attendance.js)
function sessionAdapter(s) {
  const shownAt = s.opened_at ?? s.starts_at   // a missed class never opened
  const { day, month } = dayMonth(shownAt)
  const mins = sessionMinutes(s)
  return {
    id: s.id,
    class_id: s.class_id,
    class_code: s.class_code,
    class_name: s.class_name,
    day,
    month,
    date: (shownAt ?? '').slice(0, 10),   // the day shown on the row, for the date filter
    time: hhmm(shownAt),
    opened_at: s.opened_at ?? null,
    closed_time: hhmm(s.closed_at),
    duration: mins != null ? `${mins} min` : null,
    open: s.status === 'open',
    status: s.status,
    class_date: s.class_date ?? null,
    starts_at: s.starts_at ?? null,
    ends_at: s.ends_at ?? null,
    present: s.present ?? 0,
    late: s.late ?? 0,
    excused: s.excused ?? 0,
    absent: s.absent ?? 0,
    not_recorded: s.not_recorded ?? 0,
    unid: s.unid ?? 0,
    moodle_sync_status: s.moodle_sync_status ?? null,
    moodle_synced_at: s.moodle_synced_at ?? null,
    moodle_sync_next_at: s.moodle_sync_next_at ?? null,
    moodle_sync_error: s.moodle_sync_error ?? null,
    moodle_conflicts: s.moodle_conflicts ?? [],
  }
}

const AVATAR_COLORS = [
  { bg: '#EFF6FF', color: '#1D4ED8' },
  { bg: '#F0FDF4', color: '#15803D' },
  { bg: '#FFF7ED', color: '#C2410C' },
]

function studentAdapter(s, idx, sessionOpen) {
  const c = AVATAR_COLORS[idx % AVATAR_COLORS.length]
  return {
    id: s.matric_no,
    recordId: s.record_id,
    studentId: s.student_id,
    name: s.name,
    initials: initials(s.name),
    avatarBg: c.bg,
    avatarColor: c.color,
    status: rosterStatus(s.status, sessionOpen),
    arrivedAt: s.detected_at ? hhmm(s.detected_at) : null,
    overridden: s.overridden ?? false,
  }
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

// Turns a failed sign-in into a message the user can act on
function signInError(e, wrongCredentials, local) {
  if (e.status === 401) return new Error(wrongCredentials)
  // The server's check of the email field; never show its raw 422 body
  if (e.status === 422 && local) return new Error('Enter your email address.')
  if (e.status === 503) return new Error(e.message || 'SPeCTRUM is not reachable right now. Please try again later.')
  if (!e.status) return new Error("Can't reach the SmartClass server. Check your connection and try again.")
  return e
}

// Lecturers sign in with their SPeCTRUM (Moodle) account (FR-101). With `local`, the
// browser-only administrator sign-in uses a SmartClass email + password instead.
export const login = async (identifier, password, { local = false } = {}) => {
  let data
  try {
    data = local
      ? await apiCall('POST', '/auth/login', { email: identifier.trim(), password })
      : await apiCall('POST', '/auth/moodle-login', { username: identifier.trim(), password })
  } catch (e) {
    throw signInError(e, local ? 'Wrong email or password.' : 'Wrong SPeCTRUM username or password.', local)
  }
  const allowed = local ? ['lecturer', 'admin'] : ['lecturer']
  if (!allowed.includes(data.user.role)) {
    throw new Error('This app is for lecturers. Students use the SmartClass Student app.')
  }
  setToken(data.access_token)
  setRefreshToken(data.refresh_token)
  return {
    user: {
      name: data.user.name,
      email: data.user.email,
      role: data.user.role,
      initials: initials(data.user.name),
    },
  }
}

export const getLecturer = async () => {
  const u = await apiCall('GET', '/auth/me')
  return {
    name: u.name,
    email: u.email,
    initials: initials(u.name),
    staffId: u.lecturer?.staff_id ?? '',
    faculty: u.lecturer?.dept ?? '',
    role: u.role === 'admin' ? 'Administrator' : 'Lecturer',
    roleKey: u.role,
    id: u.id,
    isAdmin: u.role === 'admin',
  }
}

export const changePassword = async (current, next) => {
  return apiCall('PUT', '/auth/me/password', { current_password: current, new_password: next })
}

// The phone's push token is removed first, while the request can still sign in (FR-212). After an
// expired session there is no token left: the DELETE is skipped (its 401 would sign out again) and
// the phone keeps the push token, so the next sign-in here registers it for whoever signs in.
export const logout = async () => {
  if (getToken() || getRefreshToken()) {
    await unregisterPush({ store: pushEnv.store, deleteToken: deletePushToken })
  }
  clearToken(); clearRefreshToken()
}

// ─── Dashboard (Module 2: FR-202) ─────────────────────────────────────────────

export const getDashboard = () => apiCall('GET', '/lecturer/dashboard')

// ─── Notifications (Module 2: FR-208–FR-214) ──────────────────────────────────

export const getNotifications = (cursor = null, limit = 20) =>
  apiCall('GET', `/notifications?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)

export const markNotificationRead = (id) => apiCall('POST', `/notifications/${id}/read`)

export const markAllNotificationsRead = () => apiCall('POST', '/notifications/read-all')

export const sendTestNotification = () => apiCall('POST', '/notifications/test')

export const getNotificationPrefs = () => apiCall('GET', '/me/notification-preferences')

export const updateNotificationPrefs = (body) => apiCall('PUT', '/me/notification-preferences', body)

export const registerPushToken = (token, platform) => apiCall('POST', '/me/push-tokens', { token, platform })

export const deletePushToken = (token) => apiCall('DELETE', `/me/push-tokens/${encodeURIComponent(token)}`)

// After sign-in on a phone: register it for push (never throws; skipped in the browser and where
// push can't work)
export const registerForPush = () => registerPush({ ...pushEnv, sendToken: registerPushToken })

// ─── Classroom interaction (Module 5: FR-501–FR-519) ──────────────────────────

const ix = (id) => `/interaction/${id}`
const lx = (id) => `/lecturer/interaction/${id}`

export const getInteraction = (id) => apiCall('GET', ix(id))
export const pauseInteraction = (id) => apiCall('POST', `${lx(id)}/close`)
export const resumeInteraction = (id) => apiCall('POST', `${lx(id)}/open`)

export const getInteractionQuestions = (id) => apiCall('GET', `${ix(id)}/questions`)
// changes: { answered?, pinned?, hidden? }
export const moderateQuestion = (id, qid, changes) => apiCall('PATCH', `${lx(id)}/questions/${qid}`, changes)

export const getInteractionPolls = (id) => apiCall('GET', `${ix(id)}/polls`)
export const createPoll = (id, body) => apiCall('POST', `${lx(id)}/polls`, body)
export const startPoll = (id, pid) => apiCall('POST', `${lx(id)}/polls/${pid}/start`)
export const closePoll = (id, pid) => apiCall('POST', `${lx(id)}/polls/${pid}/close`)
export const setPollShowResults = (id, pid, show) =>
  apiCall('PATCH', `${lx(id)}/polls/${pid}`, { show_results: Boolean(show) })

export const getQuickQuestions = (id) => apiCall('GET', `${ix(id)}/quick-questions`)
export const createQuickQuestion = (id, body) => apiCall('POST', `${lx(id)}/quick-questions`, body)
export const closeQuickQuestion = (id, qid) => apiCall('POST', `${lx(id)}/quick-questions/${qid}/close`)

export const getReactionCounts = (id) => apiCall('GET', `${lx(id)}/reactions`)
export const getConfusion = (id) => apiCall('GET', `${lx(id)}/confusion`)
// Lower everyone's reactions / "I don't understand"
export const clearReactions = (id) => apiCall('DELETE', `${lx(id)}/reactions`)
export const clearConfusion = (id) => apiCall('DELETE', `${lx(id)}/confusion`)

export const getInteractionSummary = (id) => apiCall('GET', `${lx(id)}/summary`)
// The Interaction tab: class sessions with interaction data, newest first
export const getInteractionSessions = (offset = 0, limit = 20, { courseId, from, to } = {}) =>
  apiCall('GET', `/lecturer/interaction/sessions?limit=${limit}&offset=${offset}${
    courseId != null ? `&course_id=${encodeURIComponent(courseId)}` : ''}${
    from && to ? `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : ''}`)
export const exportInteractionCsv = async (id, filename) => {
  const res = await apiCallRaw('GET', `${lx(id)}/summary.csv`)
  return saveCsv(await res.text(), filename)
}
export const exportInteractionXlsx = async (id, filename) => {
  const res = await apiCallRaw('GET', `${lx(id)}/summary.xlsx`)
  return saveXlsx(await res.arrayBuffer(), filename)
}

// ─── Quizzes (Module 6: FR-601–FR-606) ───────────────────────────────────────

const qz = (id) => `/lecturer/quizzes/${id}`

// courseId null: the quizzes of every course the lecturer teaches
export const getQuizzes = (courseId) =>
  apiCall('GET', courseId == null ? '/lecturer/quizzes' : `/lecturer/quizzes?course_id=${courseId}`)
export const getQuiz = (id) => apiCall('GET', qz(id))
export const createQuiz = (body) => apiCall('POST', '/lecturer/quizzes', body)
export const draftQuiz = (courseId, prompt, materialIds) =>
  apiCall('POST', '/lecturer/quizzes/draft', { course_id: courseId, prompt, material_ids: materialIds?.length ? materialIds : null })
export const updateQuiz = (id, changes) => apiCall('PATCH', qz(id), changes)
export const deleteQuiz = (id) => apiCall('DELETE', qz(id))
// A draft copy in another course the lecturer teaches (to publish one quiz to several courses)
export const copyQuiz = (id, courseId) => apiCall('POST', `${qz(id)}/copy`, { course_id: courseId })
export const publishQuiz = (id) => apiCall('POST', `${qz(id)}/publish`)
export const unpublishQuiz = (id) => apiCall('POST', `${qz(id)}/unpublish`)
export const closeQuiz = (id) => apiCall('POST', `${qz(id)}/close`)
export const addQuizQuestion = (id, body) => apiCall('POST', `${qz(id)}/questions`, body)
export const editQuizQuestion = (id, qid, body) => apiCall('PUT', `${qz(id)}/questions/${qid}`, body)
export const deleteQuizQuestion = (id, qid) => apiCall('DELETE', `${qz(id)}/questions/${qid}`)
export const reorderQuizQuestions = (id, ids) => apiCall('PUT', `${qz(id)}/questions/order`, { question_ids: ids })
export const approveQuizQuestions = (id, ids, approved) =>
  apiCall('PUT', `${qz(id)}/questions/approval`, { question_ids: ids, approved })
export const regenerateQuizQuestion = (id, qid, instruction) =>
  apiCall('POST', `${qz(id)}/questions/${qid}/regenerate`, { instruction: instruction?.trim() || null })
// mode: 'add' (the AI may only add questions) or 'change'.
// materialIds: the materials the AI may use from now on ([]: all of them; left out: keep the draft's choice)
export const refineQuiz = (id, prompt, mode, materialIds) =>
  apiCall('POST', `${qz(id)}/refine`, materialIds ? { prompt, mode, material_ids: materialIds } : { prompt, mode })
// Take back the last AI change (while the quiz's can_undo_ai is true)
export const undoQuizAi = (id) => apiCall('POST', `${qz(id)}/ai-undo`)

// Results and short-answer review (graded quizzes only)
export const getQuizResults = (id) => apiCall('GET', `${qz(id)}/results`)
// state: pending | flagged | graded, or all
export const getShortAnswers = (id, state) => apiCall('GET', `${qz(id)}/short-answers${state ? `?state=${state}` : ''}`)
export const scoreShortAnswer = (id, answerId, score, feedback) =>
  apiCall('PUT', `${qz(id)}/short-answers/${answerId}/score`, { score, feedback })
// One student's attempt: every question with their answer, the right one and the score
export const getQuizAttempt = (id, studentId) => apiCall('GET', `${qz(id)}/attempts/${studentId}`)
export const setQuizRelease = (id, marks, answers) => apiCall('PUT', `${qz(id)}/release`, { marks, answers })

// Hosting a live game. Every call answers with the lecturer's state of the game.
export const startGame = (id) => apiCall('POST', `${qz(id)}/game`)
export const getGame = (id) => apiCall('GET', `${qz(id)}/game`)
// action: release | reveal | pause | resume | skip, for question `number` (1-based)
export const gameAction = (id, action, number) => apiCall('POST', `${qz(id)}/game/${action}`, { number })
export const endGame = (id) => apiCall('POST', `${qz(id)}/game/end`)
// Go on by itself a few seconds after each reveal (the next question, or the end after the last one)
export const setGameAuto = (id, on) => apiCall('POST', `${qz(id)}/game/auto`, { on })
// Every question of a finished game with its answer and how the class answered
export const getGameReview = (id) => apiCall('GET', `${qz(id)}/game/review`)
export const getGameLeaderboard = (id) => apiCall('GET', `${qz(id)}/game/leaderboard`)

// ─── Learning analytics (Module 7: FR-703–FR-716) ────────────────────────────
// Per class, but the figures are the class's whole course. range: { from?, to? } (YYYY-MM-DD)

// A course's announcement (FR-217): sent to all its students and posted to its SPeCTRUM forum
export const postCourseAnnouncement = (courseId, body) =>
  apiCall('POST', `/lecturer/courses/${encodeURIComponent(courseId)}/announcements`, body)

const an = (occId) => `/lecturer/classes/${occId}/analytics`

export const getClassAnalytics = (occId, range = {}) => apiCall('GET', `${an(occId)}${rangeQuery(range)}`)
export const getStudentAnalytics = (occId, studentId, range = {}) =>
  apiCall('GET', `${an(occId)}/students/${studentId}${rangeQuery(range)}`)
// section: everything | attendance | participation | participation_details | quizzes | students | at_risk
export const exportAnalyticsCsv = async (occId, filename, range = {}, section = 'everything') => {
  const q = rangeQuery(range)
  const res = await apiCallRaw('GET', `${an(occId)}/export.csv${q}${q ? '&' : '?'}section=${encodeURIComponent(section)}`)
  return saveCsv(await res.text(), filename)
}
// Several categories as one Excel file: sections = ['attendance', 'quizzes', …]
export const exportAnalyticsXlsx = async (occId, filename, range = {}, sections = []) => {
  const q = rangeQuery(range)
  const res = await apiCallRaw('GET', `${an(occId)}/export.xlsx${q}${q ? '&' : '?'}sections=${encodeURIComponent(sections.join(','))}`)
  return saveXlsx(await res.arrayBuffer(), filename)
}
export const getRiskRules = (occId) => apiCall('GET', `${an(occId)}/rules`)
export const saveRiskRules = (occId, body) => apiCall('PUT', `${an(occId)}/rules`, body)
// state: active | cleared | all
export const getRiskAlerts = (occId, { state = 'active', includeDismissed = false } = {}) =>
  apiCall('GET', `${an(occId)}/alerts?state=${state}&include_dismissed=${includeDismissed}`)
export const followUpAlert = (occId, alertId, body) => apiCall('POST', `${an(occId)}/alerts/${alertId}/follow-up`, body)

// ─── Classes ──────────────────────────────────────────────────────────────────

// Moodle full names often start with the code ("WIA2005 Algorithm Design"), and screens show both
function courseName(code, name) {
  const rest = name.startsWith(code) ? name.slice(code.length).replace(/^[\s:–—-]+/, '') : name
  return rest || name
}

export const getClasses = async () => {
  const list = await apiCall('GET', '/classes?full=1')
  return list.map(c => ({
    id: c.id,
    code: c.course_code,
    name: courseName(c.course_code, c.course_name),
    day_of_week: c.day_of_week ?? null,
    start_time: c.start_time ?? null,
    end_time: c.end_time ?? null,
    room: c.room ?? null,
    type: c.type,
    label: c.label ?? null,
  }))
}

export const getLecturerAllClasses = async () => {
  const list = await apiCall('GET', '/classes?full=1')
  return list.map(c => ({
    id: c.id,
    course_id: c.course_id,
    code: c.course_code,
    name: courseName(c.course_code, c.course_name),
    type: c.type,
    label: c.label ?? null,
    day_of_week: c.day_of_week,
    start_time: c.start_time,
    end_time: c.end_time,
    enrolled_count: c.enrolled_count ?? 0,
    room: c.room ?? null,
  }))
}

export const getClassStudents = async (classId) => {
  const list = await apiCall('GET', `/classes/${classId}/students`)
  return list.map(s => ({
    id: s.id,
    name: s.name,
    matric: s.matric_no,
    initials: initials(s.name),
    faceEnrolled: s.face_enrolled,
  }))
}

export const getCurrentClass = async () => {
  const list = await getClasses()
  return list[0] ?? null
}

// ─── Sessions ─────────────────────────────────────────────────────────────────

export const getSessions = async () => {
  const list = await apiCall('GET', '/lecturer/sessions')
  return list.map(sessionAdapter)
}

export const openSession = async (classId, options = {}) => {
  const s = await apiCall('POST', '/lecturer/sessions', { occurrence_id: classId, ...options })
  return sessionAdapter(s)
}

// End the class early (FR-220)
export const closeSession = async (sessionId) => {
  const s = await apiCall('PUT', `/lecturer/sessions/${sessionId}/close`)
  return sessionAdapter(s)
}

export const extendSession = async (sessionId, minutes) =>
  sessionAdapter(await apiCall('POST', `/lecturer/sessions/${sessionId}/extend`, { minutes }))

// A class the job couldn't tell was held (FR-317)
export const confirmSession = async (sessionId, held) =>
  sessionAdapter(await apiCall('POST', `/lecturer/sessions/${sessionId}/confirm`, { held }))

// Moodle sync now instead of at the next try (FR-311)
export const retryMoodleSync = async (sessionId) =>
  sessionAdapter(await apiCall('POST', `/lecturer/sessions/${sessionId}/moodle-sync`))

// keep: 'smartclass' | 'moodle' (FR-316)
export const resolveMoodleConflict = async (sessionId, recordId, keep) =>
  sessionAdapter(await apiCall('POST', `/lecturer/sessions/${sessionId}/moodle-conflicts/${recordId}`, { keep }))

// ─── Class schedule (FR-219) ──────────────────────────────────────────

// All of day/start/end, or all null to clear the weekly slot. Moodle sync never overwrites it.
export const setWeeklySchedule = async (classId, { day, start, end, room }) => {
  const c = await apiCall('PUT', `/lecturer/classes/${classId}/schedule`, {
    day_of_week: day || null,
    start_time: start || null,
    end_time: end || null,
    room: room?.trim() || null,
  })
  return { day_of_week: c.day_of_week, start_time: c.start_time, end_time: c.end_time, room: c.room }
}

// ─── Attendance ───────────────────────────────────────────────────────────────

export const getStudents = async (sessionId, { sessionOpen = false } = {}) => {
  const list = await apiCall('GET', `/lecturer/sessions/${sessionId}/attendance`)
  return list.map((s, i) => studentAdapter(s, i, sessionOpen))
}

// "Says they're here" flags of one session, pending first (FR-314, FR-315)
export const getSessionFlags = (sessionId) => apiCall('GET', `/lecturer/flags?session_id=${sessionId}`)

export const confirmFlag = (flagId) => apiCall('POST', `/lecturer/flags/${flagId}/confirm`)

export const rejectFlag = (flagId, reason) =>
  apiCall('POST', `/lecturer/flags/${flagId}/reject`, { reason })

// The closest unmatched crop (FR-407); needs the token, so it goes through AuthImage
export const flagCropPath = (flagId) => `/lecturer/flags/${flagId}/crop`

// Any of the four statuses, with an optional reason that is audited (FR-304)
export const overrideAttendance = async (recordId, newStatus, sessionId, studentId, reason) => {
  const body = { status: newStatus, reason: cleanReason(reason) }
  if (recordId) {
    return apiCall('PUT', `/attendance/${recordId}/override`, body)
  }
  return apiCall('PUT', `/lecturer/sessions/${sessionId}/attendance/override`, { student_id: studentId, ...body })
}

export const exportSessionCsv = async (sessionId, filename) => {
  const res = await apiCallRaw('GET', `/lecturer/sessions/${sessionId}/export?format=csv`)
  const csvText = await res.text()
  return saveCsv(csvText, filename)
}

// The same reports as PDF (FR-313). filename: the CSV's name, saved with .pdf instead.
export const exportAttendancePdf = async ({ scope, id, filename, dateParams = {} }) => {
  const path = scope === 'session' ? `/lecturer/sessions/${id}/export` : `/lecturer/occurrences/${id}/attendance/export`
  const res = await apiCallRaw('GET', `${path}${query({ ...dateParams, format: 'pdf' })}`)
  return savePdf(await res.arrayBuffer(), filename.replace(/\.csv$/i, '.pdf'))
}

export const exportOccurrenceCsv = async (occId, filename, dateParams = {}) => {
  const qs = Object.keys(dateParams).length
    ? '?' + Object.entries(dateParams).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    : ''
  const res = await apiCallRaw('GET', `/lecturer/occurrences/${occId}/attendance/export${qs}`)
  const csvText = await res.text()
  return saveCsv(csvText, filename)
}

// Students × closed sessions of one class over an optional { from, to } range (FR-309)
export const getClassAttendanceReport = async (occId, { from, to } = {}) => {
  const qs = [from && `from=${encodeURIComponent(from)}`, to && `to=${encodeURIComponent(to)}`].filter(Boolean).join('&')
  return apiCall('GET', `/lecturer/classes/${occId}/attendance/report${qs ? `?${qs}` : ''}`)
}

// ─── Face verification queue (FR-113) ────────────────────────────────────────

// Submissions waiting for review, oldest first; only students of the lecturer's courses
export const getPendingFaceSubmissions = async () => apiCall('GET', '/face-verification/pending')

export const approveFaceSubmission = async (id) => apiCall('POST', `/face-verification/${id}/approve`)

export const rejectFaceSubmission = async (id, reason) =>
  apiCall('POST', `/face-verification/${id}/reject`, { reason: reason.trim() })

// A review photo needs the token. An <img> can't send it, and Android's Image drops `headers`
// (new architecture), so the photo is fetched here: a blob URL on web (the caller revokes it),
// a data URI on phones.
export const fetchFaceImageUri = async (path, { web = false } = {}) => {
  const blob = await (await apiCallRaw('GET', path)).blob()
  if (web) return URL.createObjectURL(blob)
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error("Couldn't read the photo"))
    reader.readAsDataURL(blob)
  })
}

// ─── Admin area (browser only; the server answers 403 to anyone but an admin) ───

const query = (params) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
  return parts.length ? `?${parts.join('&')}` : ''
}

// Accounts (FR-103, FR-108): { items, total, page, limit }
export const adminListUsers = async ({ q, role, status, page = 1, limit = 50 } = {}) =>
  apiCall('GET', `/admin/users${query({ q: q?.trim(), role, status, page, limit })}`)

export const adminDeactivateUser = async (id) => apiCall('DELETE', `/admin/users/${id}`)

export const adminReactivateUser = async (id) => apiCall('POST', `/admin/users/${id}/reactivate`)

export const adminCreateAdmin = async ({ name, email, password }) =>
  apiCall('POST', '/admin/users', { name: name.trim(), email: email.trim(), password, role: 'admin' })

// Deletes the student's face data and closes a pending submission (FR-117)
export const adminResetFaceData = async (userId) => apiCall('DELETE', `/admin/students/${userId}/face-data`)

export const adminAuditLogs = async ({ page = 1, limit = 50 } = {}) =>
  apiCall('GET', `/admin/audit-logs${query({ page, limit })}`)

// Moodle sync (FR-104): the last full sync (null before the first) and "Sync now"
export const adminLastSync = async () => apiCall('GET', '/admin/moodle/sync')

export const adminSyncNow = async () => apiCall('POST', '/admin/moodle/sync')

// Camera devices (FR-408). The key comes back only from register/regenerate and is never stored.
export const adminListDevices = async () => apiCall('GET', '/admin/devices')
export const adminRegisterDevice = async ({ name, room }) =>
  apiCall('POST', '/admin/devices', { name: name.trim(), room: room.trim() })
export const adminRegenerateDeviceKey = async (id) => apiCall('POST', `/admin/devices/${id}/regenerate-key`)

// ─── AI Learning Assistant (Module 8) ────────────────────────────────────────

// Courses the lecturer teaches, with how many materials are indexed (FR-815)
export const getAssistantCourses = async () => {
  const list = await apiCall('GET', '/lecturer/assistant/courses')
  return list.map(c => ({
    id: c.course_id,
    code: c.code,
    name: courseName(c.code, c.name),
    indexedMaterials: c.indexed_materials ?? 0,
    appAnswers: !!c.app_answers,
  }))
}

// Each material's processing status (FR-804)
export const getMaterials = async (courseId) => {
  const list = await apiCall('GET', `/kb/courses/${courseId}/materials`)
  return list.map(m => ({
    id: m.id,
    title: m.title,
    fileName: m.file_name,
    section: m.section_name ?? null,
    status: m.status,
    errorText: m.error_text ?? null,
    units: m.unit_count ?? null,
    chunks: m.chunk_count ?? 0,
  }))
}

// "Sync now": pull changes from Moodle immediately (FR-803)
export const syncMaterials = async (courseId) => apiCall('POST', `/kb/courses/${courseId}/sync`)

// Anonymised question trends (FR-813, NFR-09)
export const getQuestionTrends = async (courseId) => {
  const t = await apiCall('GET', `/lecturer/assistant/trends/${courseId}`)
  return {
    mostAsked: t.most_asked_topics ?? [],
    mostCited: t.most_cited_materials ?? [],
    uncovered: t.topics_materials_dont_cover ?? [],
  }
}

// The lecturer's own private chats (FR-815), newest first, for all their courses
export const getLecturerSessions = async () => apiCall('GET', '/lecturer/assistant/sessions')

export const createLecturerSession = async (courseId) =>
  apiCall('POST', '/lecturer/assistant/sessions', { course_id: courseId })

export const renameLecturerSession = async (sessionId, title) =>
  apiCall('PATCH', `/lecturer/assistant/sessions/${sessionId}`, { title })

export const deleteLecturerSession = async (sessionId) =>
  apiCall('DELETE', `/lecturer/assistant/sessions/${sessionId}`)

export const getLecturerMessages = async (sessionId) =>
  apiCall('GET', `/lecturer/assistant/sessions/${sessionId}/messages`)

export const sendLecturerMessage = async (sessionId, content) =>
  apiCall('POST', `/lecturer/assistant/sessions/${sessionId}/messages`, { content })

// "Before next class" summary (FR-816)
// The topics and questions the class most often gets wrong (FR-824): counts only, no names
export const getMostMissed = async (courseId) =>
  apiCall('GET', `/lecturer/assistant/courses/${courseId}/most-missed`)

export const getBeforeClass = async (courseId) =>
  apiCall('GET', `/lecturer/assistant/before-class/${courseId}`)

// Renamed or moved Moodle sections, without downloading files; → how many names changed
export const refreshMaterialNames = async (courseId) =>
  (await apiCall('POST', `/lecturer/quizzes/courses/${courseId}/materials/refresh`)).changed

// The Quiz tab's courses: the courses taught (with indexed materials), each with its classes' times,
// rooms and student count from /classes when that can be read
export const getQuizCourses = async () => {
  const [courses, classes] = await Promise.all([
    getAssistantCourses(),
    apiCall('GET', '/classes?full=true').catch(() => []),
  ])
  return courses.map(c => {
    const mine = classes.filter(k => k.course_id === c.id)
    const lecture = mine.find(k => k.type === 'LECTURE') ?? mine[0]
    return {
      ...c,
      classType: lecture?.type ?? null,
      day_of_week: lecture?.day_of_week ?? null,
      start_time: lecture?.start_time ?? null,
      end_time: lecture?.end_time ?? null,
      room: lecture?.room ?? null,
      enrolled: mine.length ? Math.max(...mine.map(k => k.enrolled_count ?? 0)) : null,
    }
  })
}
