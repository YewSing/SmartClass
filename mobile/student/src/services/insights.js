// The student's own learning insights (plan-shino.md S67; FR-705, FR-706): pure helpers that turn
// `GET /student/me/insights?course_id=` (S62) into what the Insights screen shows. Every figure is the
// student's own; quiz figures count only released results. An indicator below its minimum shows
// "Not enough data yet" instead of a figure (FR-706), but its raw counts stay visible.

export const NOT_ENOUGH = 'Not enough data yet'

// One entry per course from `GET /classes` (a course can have a lecture and a tutorial), by code
export function coursesFromClasses(classes) {
  const seen = new Map()
  for (const c of classes ?? []) {
    if (c?.course_id == null || seen.has(c.course_id)) continue
    seen.set(c.course_id, { id: c.course_id, code: c.course_code ?? '', name: c.course_name ?? '' })
  }
  return [...seen.values()].sort((a, b) => a.code.localeCompare(b.code))
}

// The course to show: the one asked for if the student has it, else the first
export function pickCourse(courses, wanted) {
  if (!courses?.length) return null
  return courses.find(c => c.id === wanted) ?? courses[0]
}

export function percentText(value, digits = 0) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return `${Number(value).toFixed(digits).replace(/\.0+$/, '')}%`
}

// 0-1 rates (games, topic mastery) as a percent
export function rateText(rate) {
  return rate == null ? '—' : percentText(rate * 100)
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`
}

// Green at or above 80, orange from 50, red below; gray without a figure
export function toneFor(percent) {
  if (percent == null) return 'gray'
  if (percent >= 80) return 'green'
  if (percent >= 50) return 'orange'
  return 'red'
}

const STATUS = {
  present: { label: 'Present', tone: 'green' },
  late:    { label: 'Late', tone: 'yellow' },
  excused: { label: 'Excused', tone: 'blue' },
  absent:  { label: 'Absent', tone: 'red' },
}

export function statusInfo(status) {
  return STATUS[status] ?? { label: status ?? '—', tone: 'gray' }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 'YYYY-MM-DD' → '3 Dec' (read as a calendar day, never shifted by time zone)
export function dayLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  if (!m) return '—'
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`
}

export function attendanceView(a, bySession = []) {
  const enough = !!a?.enough_data
  const counted = a?.counted_sessions ?? 0
  return {
    enough,
    figure: enough ? percentText(a.rate, 1) : NOT_ENOUGH,
    tone: enough ? toneFor(a.rate) : 'gray',
    note: enough
      ? `Attended ${plural((a.present ?? 0) + (a.late ?? 0), 'class', 'classes')} of ${counted}`
      : `${plural(counted, 'class', 'classes')} so far; the rate shows after a few more.`,
    counts: [
      { key: 'present', label: 'Present', value: a?.present ?? 0, tone: 'green' },
      { key: 'late', label: 'Late', value: a?.late ?? 0, tone: 'yellow' },
      { key: 'excused', label: 'Excused', value: a?.excused ?? 0, tone: 'blue' },
      { key: 'absent', label: 'Absent', value: a?.absent ?? 0, tone: 'red' },
    ],
    streak: (a?.consecutive_absences ?? 0) >= 2
      ? `Missed the last ${a.consecutive_absences} classes in a row` : null,
    sessions: (bySession ?? []).map(s => ({
      id: s.session_id, date: dayLabel(s.date), ...statusInfo(s.status),
    })),
  }
}

export function engagementView(e) {
  const enough = !!e?.enough_data
  const sessions = e?.sessions ?? 0
  return {
    enough,
    figure: enough ? `${Number(e.per_session ?? 0).toFixed(1)}` : NOT_ENOUGH,
    note: enough
      ? `actions per class, over ${plural(sessions, 'class', 'classes')}`
      : `${plural(sessions, 'class', 'classes')} so far; the average shows after a few more.`,
    counts: [
      { key: 'polls', label: 'Polls answered', value: e?.polls_answered ?? 0 },
      { key: 'questions', label: 'Questions asked', value: e?.questions ?? 0 },
      { key: 'reactions', label: 'Reactions', value: e?.reactions ?? 0 },
      { key: 'quick', label: 'Quick answers', value: e?.quick_answers ?? 0 },
      { key: 'upvotes', label: 'Upvotes', value: e?.upvotes ?? 0 },
      { key: 'confusion', label: '"I don\'t understand"', value: e?.confusion ?? 0 },
    ],
    hint: 'Anonymous questions are not counted here.',
  }
}

const TREND = {
  up: { label: 'Improving', icon: 'trending-up', tone: 'green' },
  down: { label: 'Dropping', icon: 'trending-down', tone: 'red' },
  flat: { label: 'Steady', icon: 'remove', tone: 'gray' },
}

export function gradedView(g) {
  const enough = !!g?.enough_data
  const done = g?.quizzes ?? 0
  return {
    enough,
    figure: enough ? percentText(g.average, 1) : NOT_ENOUGH,
    tone: enough ? toneFor(g.average) : 'gray',
    note: enough
      ? `average over ${plural(done, 'graded quiz', 'graded quizzes')}`
      : done ? `${plural(done, 'released result')} so far; the average shows after a few more.`
        : 'No released graded quiz results yet.',
    trend: enough && g.trend ? TREND[g.trend] ?? null : null,
    scores: (g?.scores ?? []).map(s => ({
      id: s.quiz_id, title: s.quiz_title, date: dayLabel(s.date),
      score: s.complete ? percentText(s.percent, 1) : 'Being marked',
      tone: s.complete ? toneFor(s.percent) : 'gray',
    })),
  }
}

export function gameView(g) {
  const enough = !!g?.enough_data
  const held = g?.games_held ?? 0
  return {
    enough,
    figure: enough ? `${g.games_played ?? 0} of ${held}` : NOT_ENOUGH,
    note: enough ? 'games played' : held ? `${plural(held, 'game')} held so far.` : 'No class games yet.',
    correct: (g?.questions_answered ?? 0) > 0
      ? `${rateText(g.correct_rate)} correct (${g.correct_count} of ${g.questions_answered})` : null,
  }
}

// Topic mastery, weakest first among those with enough answers; the rest after, by name
export function masteryView(topics) {
  const rows = (topics ?? []).map(t => {
    const percent = t.correct_rate == null ? null : t.correct_rate * 100
    const marked = (t.question_count ?? 0) - (t.pending_count ?? 0)
    return {
      key: `${t.quiz_type}-${t.topic ?? ''}`,
      topic: t.topic ?? 'Other questions',
      enough: !!t.enough_data,
      figure: t.enough_data ? percentText(percent) : NOT_ENOUGH,
      percent: t.enough_data ? percent : null,
      tone: t.enough_data ? toneFor(percent) : 'gray',
      note: `${t.correct_count ?? 0} of ${plural(marked, 'question')} right`,
    }
  })
  return rows.sort((a, b) => {
    if (a.enough !== b.enough) return a.enough ? -1 : 1
    if (a.enough && a.percent !== b.percent) return a.percent - b.percent
    return a.topic.localeCompare(b.topic)
  })
}

// Topic mastery as the screen shows it: with up to 3 judged topics one list (weakest first); with more, the
// 3 weakest ("Needs practice") and the 3 strongest ("Strong"); topics without enough answers are only counted
export const MASTERY_SIDE = 3
export function masteryGroups(rows, side = MASTERY_SIDE) {
  const judged = (rows ?? []).filter(r => r.enough)
  const waiting = (rows ?? []).length - judged.length
  if (judged.length <= side) return { all: judged, weak: [], strong: [], waiting }
  const strong = [...judged].reverse().slice(0, Math.min(side, judged.length - side))
  return { all: [], weak: judged.slice(0, side), strong, waiting }
}

// A long list folded to its newest `n` (the list is oldest first): newest first, the rest counted
export const FOLD = { sessions: 5, scores: 3 }
export function newestFirst(list, n, all = false) {
  const items = [...(list ?? [])].reverse()
  return { items: all ? items : items.slice(0, n), more: Math.max(0, items.length - n) }
}

// Everything the screen needs for one course's reply
export function insightsView(ins) {
  if (!ins) return null
  return {
    course: { id: ins.course_id, code: ins.course_code, name: ins.course_name },
    attendance: attendanceView(ins.attendance, ins.attendance_by_session),
    engagement: engagementView(ins.engagement),
    graded: gradedView(ins.graded),
    games: gameView(ins.games),
    mastery: {
      graded: masteryGroups(masteryView(ins.topic_mastery?.graded)),
      game: masteryGroups(masteryView(ins.topic_mastery?.game)),
    },
  }
}
