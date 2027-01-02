import {
  apiCall, apiUpload, setToken, clearToken, setRefreshToken, clearRefreshToken, getToken, getRefreshToken,
} from './client'
import { enrolmentParts } from './faceEnrolment'
import { toCourseView } from './attendance'
import { coursesFromClasses } from './insights'
import { registerPush, unregisterPush } from './pushRegistration'
import { pushEnv } from './pushDevice'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initials(name = '') {
  return name.split(' ').map(p => p[0]).join('').substring(0, 2).toUpperCase()
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

// Turns a failed sign-in into a message the student can act on
function signInError(e) {
  if (e.status === 401) return new Error('Wrong SPeCTRUM username or password.')
  if (e.status === 503) return new Error(e.message || 'SPeCTRUM is not reachable right now. Please try again later.')
  if (!e.status) return new Error("Can't reach the SmartClass server. Check your connection and try again.")
  return e
}

// Students sign in with their SPeCTRUM (Moodle) account (FR-101)
export const login = async (username, password) => {
  let data
  try {
    data = await apiCall('POST', '/auth/moodle-login', { username: username.trim(), password })
  } catch (e) {
    throw signInError(e)
  }
  if (data.user.role !== 'student') {
    throw new Error('This app is for students. Lecturers use the SmartClass Lecturer app.')
  }
  setToken(data.access_token)
  setRefreshToken(data.refresh_token)
  return { user: data.user }
}

// A one-use ticket switches the Moodle browser session to this SmartClass user's linked account.
export const createMoodleSsoHandoff = (url) =>
  apiCall('POST', '/auth/moodle-sso-ticket', { url })

export const getStudent = async () => {
  const u = await apiCall('GET', '/auth/me')
  return {
    roleKey: u.role,
    name: u.name,
    email: u.email,
    initials: initials(u.name),
    matricNo: u.student?.matric_no ?? '',
    programme: u.student?.programme ?? '',
    faculty: u.student?.faculty ?? '',
    yearSem: u.student?.year_sem ?? '',
  }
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

// ─── Dashboard (Module 2: FR-201, FR-203) ─────────────────────────────────────

export const getDashboard = () => apiCall('GET', '/student/me/dashboard')
// A course's SPeCTRUM main page: visible sections and modules
export const getMoodleCourse = (courseId) => apiCall('GET', `/student/me/courses/${encodeURIComponent(courseId)}/moodle`)
export const moodleFilePath = (courseId, moduleId) =>
  `/student/me/courses/${encodeURIComponent(courseId)}/moodle/files/${encodeURIComponent(moduleId)}`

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

// After sign-in: register this phone for push (never throws; skipped where push can't work)
export const registerForPush = () => registerPush({ ...pushEnv, sendToken: registerPushToken })

// ─── Live class interaction (Module 5: FR-501–FR-519) ─────────────────────────
// Keyed to the attendance (class) session id; every write is refused (409) once the class ends.

export const getInteraction = (sessionId) => apiCall('GET', `/interaction/${sessionId}`)

export const getInteractionQuestions = (sessionId) => apiCall('GET', `/interaction/${sessionId}/questions`)

export const askQuestion = (sessionId, text, anonymous) =>
  apiCall('POST', `/interaction/${sessionId}/questions`, { text, anonymous: !!anonymous })

export const upvoteQuestion = (sessionId, questionId) =>
  apiCall('POST', `/interaction/${sessionId}/questions/${questionId}/upvote`)

export const getInteractionPolls = (sessionId) => apiCall('GET', `/interaction/${sessionId}/polls`)

export const votePoll = (sessionId, pollId, optionIds) =>
  apiCall('POST', `/interaction/${sessionId}/polls/${pollId}/vote`, { option_ids: optionIds })

export const getQuickQuestions = (sessionId) => apiCall('GET', `/interaction/${sessionId}/quick-questions`)

export const answerQuickQuestion = (sessionId, quickId, text) =>
  apiCall('POST', `/interaction/${sessionId}/quick-questions/${quickId}/answer`, { text })

export const sendReaction = (sessionId, kind) =>
  apiCall('POST', `/interaction/${sessionId}/reactions`, { kind })

export const cancelReaction = (sessionId) => apiCall('DELETE', `/interaction/${sessionId}/reactions`)

export const pressConfusion = (sessionId, topic) =>
  apiCall('POST', `/interaction/${sessionId}/confusion`, topic ? { topic } : {})

export const cancelConfusion = (sessionId) => apiCall('DELETE', `/interaction/${sessionId}/confusion`)

// What this student has on right now: { reaction, confused, topic }
export const getMySignals = (sessionId) => apiCall('GET', `/interaction/${sessionId}/my-signals`)

// ─── Quizzes (Module 6: FR-607, FR-608, FR-616) ───────────────────────────────
// The server times every attempt; a 409 means time is up (or the quiz isn't open).

export const getMyQuizzes = () => apiCall('GET', '/student/me/quizzes')

// Start (201) or resume (200) the one graded attempt
export const startQuizAttempt = (quizId) => apiCall('POST', `/student/me/quizzes/${quizId}/attempt`)

export const getQuizAttempt = (quizId) => apiCall('GET', `/student/me/quizzes/${quizId}/attempt`)

// body: { option_index } or { text }; null clears
export const saveQuizAnswer = (quizId, questionId, body) =>
  apiCall('PUT', `/student/me/quizzes/${quizId}/attempt/answers/${questionId}`, body)

// Per-question timer: done with this question (after the last one the attempt is submitted)
export const nextQuizQuestion = (quizId, questionId) =>
  apiCall('POST', `/student/me/quizzes/${quizId}/attempt/next`, { question_id: questionId })

export const submitQuizAttempt = (quizId) => apiCall('POST', `/student/me/quizzes/${quizId}/attempt/submit`)

export const getQuizResult = (quizId) => apiCall('GET', `/student/me/quizzes/${quizId}/result`)

// Playing a live game. Every call answers with the student's own state of the game;
// 404 before the lecturer starts it.
export const getMyGame = (quizId) => apiCall('GET', `/student/me/quizzes/${quizId}/game`)
export const joinGame = (quizId) => apiCall('POST', `/student/me/quizzes/${quizId}/game/join`)
// body: { option_index } or { text }; the first answer stands
export const answerGame = (quizId, questionId, body) =>
  apiCall('PUT', `/student/me/quizzes/${quizId}/game/answers/${questionId}`, body)
export const getMyGameLeaderboard = (quizId) => apiCall('GET', `/student/me/quizzes/${quizId}/game/leaderboard`)
// Every question of the finished game with the right answer and the student's own
export const getMyGameReview = (quizId) => apiCall('GET', `/student/me/quizzes/${quizId}/game/review`)

// ─── Insights (Module 7) ─────────────────────────────────────────────────────

// The student's own courses (one per course, from their classes) and their own insights in one (FR-705)
export const getInsightCourses = async () => coursesFromClasses(await apiCall('GET', '/classes'))
export const getMyInsights = (courseId, { from, to } = {}) =>
  apiCall('GET', `/student/me/insights?course_id=${encodeURIComponent(courseId)}${
    from && to ? `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : ''}`)

// ─── Classes ──────────────────────────────────────────────────────────────────

export const getEnrolledClasses = async () => {
  const list = await apiCall('GET', '/classes')
  const ACCENT_COLORS = ['#0E6FBF', '#7C3AED', '#E03A3A', '#12A564']
  return list.map((c, i) => ({
    id: c.id,
    courseId: c.course_id,
    code: c.course_code,
    name: c.course_name,
    type: c.type,
    label: c.label ?? null,
    venue: c.room ?? '',
    lecturer: c.lecturer_name ?? '—',
    day_of_week: c.day_of_week ?? '',
    start_time: c.start_time ?? '',
    end_time: c.end_time ?? '',
    accentColor: ACCENT_COLORS[i % ACCENT_COLORS.length],
    liveSession: false,
    attendedCount: 0,
    totalSessions: 0,
    status: 'ok',
    nextSchedule: null,
  }))
}

// ─── Attendance ───────────────────────────────────────────────────────────────

// Per-course rate, counts and session history (FR-308, T32)
export const getAttendanceCourses = async () => {
  const [courses, classes] = await Promise.all([
    apiCall('GET', '/student/me/attendance/courses'),
    apiCall('GET', '/classes'),
  ])
  const occLookup = {}
  for (const c of classes) occLookup[c.id] = { venue: c.room ?? '', lecturer: c.lecturer_name ?? '' }
  return courses.map(c => toCourseView(c, occLookup))
}

// "I'm here but wasn't recognised" (FR-314): once per open session with no record
export const flagNotRecognised = (sessionId) =>
  apiCall('POST', `/student/me/sessions/${sessionId}/flag`)

// The student's own flags, newest first (FR-315)
export const getMyFlags = (sessionId) =>
  apiCall('GET', sessionId != null ? `/student/me/flags?session_id=${sessionId}` : '/student/me/flags')

// ─── AI Learning Assistant (Module 8) ─────────────────────────────────────────

export const getAssistantCourses = () => apiCall('GET', '/student/assistant/courses')

// All chats (history panel), or one course's
export const getChatSessions = (courseId = null) =>
  apiCall('GET', courseId != null ? `/student/assistant/sessions?course_id=${courseId}` : '/student/assistant/sessions')

export const createChatSession = (courseId) =>
  apiCall('POST', '/student/assistant/sessions', { course_id: courseId })

export const renameChatSession = (sessionId, title) =>
  apiCall('PATCH', `/student/assistant/sessions/${sessionId}`, { title })

export const deleteChatSession = (sessionId) =>
  apiCall('DELETE', `/student/assistant/sessions/${sessionId}`)

export const getChatMessages = (sessionId) =>
  apiCall('GET', `/student/assistant/sessions/${sessionId}/messages`)

export const sendChatMessage = (sessionId, content) =>
  apiCall('POST', `/student/assistant/sessions/${sessionId}/messages`, { content })

// A study tool inside a chat (FR-810/811): the request and the result are saved as chat messages
export const runChatTool = (sessionId, kind, topic) =>
  apiCall('POST', `/student/assistant/sessions/${sessionId}/tools`, { kind, topic })

// Remember the last score on a practice set
export const savePracticeScore = (messageId, correct, total) =>
  apiCall('PATCH', `/student/assistant/messages/${messageId}/score`, { correct, total })

// Related YouTube videos and search keywords for a topic (FR-812)
export const getRelatedVideos = (courseId, topic) =>
  apiCall('POST', '/student/assistant/youtube', { course_id: courseId, topic })

// Learning help from released quiz answers (FR-821 to FR-823). No topics while a graded quiz runs.
export const getWeakTopics = async (courseId) =>
  (await apiCall('GET', `/student/assistant/courses/${courseId}/weak-topics`)).topics ?? []

export const explainQuizAnswer = (courseId, quizId, questionId) =>
  apiCall('POST', `/student/assistant/courses/${courseId}/quizzes/${quizId}/questions/${questionId}/explain`)

// ─── Face enrolment (FR-109, FR-110, FR-115, FR-116) ──────────────────────────

export const getFaceConsent = () => apiCall('GET', '/student/me/face-consent')

export const giveFaceConsent = (version) =>
  apiCall('POST', '/student/me/face-consent', { version })

export const withdrawFaceConsent = () => apiCall('DELETE', '/student/me/face-consent')

export const getFaceEnrolment = () => apiCall('GET', '/student/me/face-enrolment')

// selfies: [{ uri }], card: { uri }. A 422 carries `detail` = { reasons, message, can_submit_anyway, ... }
export const submitFaceEnrolment = (selfies, card, submitAnyway = false) =>
  apiUpload('POST', '/student/me/face-enrolment', () => {
    const form = new FormData()
    for (const [name, value] of enrolmentParts(selfies, card, submitAnyway)) form.append(name, value)
    return form
  })
