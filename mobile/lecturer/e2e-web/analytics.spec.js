// Lecturer learning analytics (plan-shino.md S66, reworked 2026-12-11; FR-703, FR-704, FR-707, FR-709, FR-712).
// backend/scripts/e2e_analytics.py builds the course E2E701 taught by devlecturer: four students, four finished
// classes 28, 21, 14 and 7 days ago (rates 100%, 75%, 66.7%, 50%; Aina 66.7% attendance; Bala 25% and 3 absences in
// a row; Chong stopped taking part; Devi fine), one graded quiz taken today (average 75%, topic "Sorting" 75%) and
// the S64 evaluation, so 3 students / 4 alerts are open and devlecturer has the at-risk notifications.
// The lecturer opens a notification → the course's at-risk list, reads the KPI cards and every tab, steps the time
// range by week, picks a custom range, downloads each tab's CSV from the one Export sheet, drills into a student (range kept), follows up /
// dismisses alerts and changes a threshold. Then the same at phone width, with the sparse-data states.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const API = `http://127.0.0.1:${Number(process.env.E2E_WEB_API_PORT || 8001)}`
const script = (...args) =>
  execFileSync('python', ['scripts/e2e_analytics.py', ...args], { cwd: BACKEND, stdio: 'pipe' }).toString()

const visible = (locator) => locator.filter({ visible: true }).first()
const all = (page, id) => page.getByTestId(id).filter({ visible: true })
const byId = (page, id) => visible(page.getByTestId(id))
const CLASS = 'E2E701 — E2E Analytics Course'

// Dates as the app shows them (local time, like the seed's date.today())
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const daysAgo = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d }
function weekLabel(day) {
  const a = new Date(day); a.setDate(a.getDate() - ((a.getDay() + 6) % 7))
  const b = new Date(a); b.setDate(a.getDate() + 6)
  if (a.getFullYear() !== b.getFullYear()) {
    return `${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`
  }
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${MONTHS[a.getMonth()]}`
    : `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]}`
}
// The week's dates in a CSV name: YYYYMMDD_YYYYMMDD (Monday to Sunday)
function weekSpan(day) {
  const a = new Date(day); a.setDate(a.getDate() - ((a.getDay() + 6) % 7))
  const b = new Date(a); b.setDate(a.getDate() + 6)
  return `${ymd(a).replaceAll('-', '')}_${ymd(b).replaceAll('-', '')}`
}

test.beforeAll(() => {
  JSON.parse(script('seed', '--api', API).trim().split('\n').pop())
})
test.afterAll(() => { script('teardown') })

async function login(page) {
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(byId(page, 'home-class-card')).toBeVisible()
}

async function chooseClass(page) {
  await byId(page, 'analytics-class').click()
  await visible(page.getByTestId('analytics-class-option').filter({ hasText: CLASS })).click()
  await expect(byId(page, 'analytics-class')).toContainText(CLASS)
  await expect(byId(page, 'analytics-course')).toContainText('E2E701')
}

async function chooseRange(page, label) {
  await byId(page, 'analytics-range').click()
  await visible(page.getByTestId('analytics-range-option').filter({ hasText: label })).click()
}

// The top bar's one Export opens a sheet: M3's attendance report, and "This tab"
async function openExport(page) {
  await byId(page, 'analytics-attendance-export').click()
  await expect(byId(page, 'analytics-export-sheet')).toBeVisible()
  await expect(visible(page.getByText('Export Attendance', { exact: true }))).toBeVisible()
}

// Downloads the tab's CSV from the Export sheet; `tabText` checks what the sheet says it will export
async function csv(page, expectedName, tabText) {
  await openExport(page)
  if (tabText) await expect(byId(page, 'analytics-export-tab')).toContainText(tabText)
  const [download] = await Promise.all([page.waitForEvent('download'), byId(page, 'analytics-export').click()])
  expect(download.suggestedFilename()).toBe(expectedName)
  await expect(visible(page.getByText(`Downloaded ${expectedName}`, { exact: true }))).toBeVisible()
  await expect(all(page, 'analytics-export-sheet')).toHaveCount(0)       // the sheet closed
  return fs.readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/)
}

async function noSidewaysScroll(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

const riskStudent = (page, name) => visible(all(page, 'analytics-risk-student').filter({ hasText: name }))
const tabCount = (page, key) => byId(page, `analytics-tab-${key}`)

test.describe.configure({ mode: 'serial' })

test.describe('at 1280 px', () => {
  test('notification → at-risk list, KPI cards, every tab, ranges, section CSVs, drill-down, follow-up, thresholds', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)

    // The at-risk notification opens this course's at-risk list; its count says what it means
    await byId(page, 'notif-bell').click()
    const note = visible(all(page, 'notif-item').filter({ hasText: 'E2E Analytics Bala' }))
    await expect(note).toContainText('Student at risk in E2E701')
    await note.click()
    await expect(byId(page, 'analytics-class')).toContainText(CLASS)
    await expect(all(page, 'analytics-risk-student')).toHaveCount(3)
    await expect(all(page, 'analytics-alert')).toHaveCount(4)
    await expect(byId(page, 'analytics-risk-count')).toContainText('3')
    await expect(byId(page, 'analytics-risk-count')).toContainText('students with open alerts')
    await expect(tabCount(page, 'risk')).toContainText('3')
    const bala = riskStudent(page, 'E2E Analytics Bala')
    await expect(bala.getByTestId('analytics-alert')).toHaveCount(2)
    await expect(bala).toContainText('Low attendance')
    await expect(bala).toContainText('Consecutive absences')
    await expect(bala.getByTestId('analytics-alert-status').first()).toHaveText('New')
    await expect(all(page, 'analytics-export')).toHaveCount(0)              // no per-tab CSV button any more
    const risk = await csv(page, 'analytics_E2E701_at_risk.csv', 'At risk · the current list')
    expect(risk[0]).toMatch(/^Matric no,Name,Rule,Evidence/)
    expect(risk).toHaveLength(5)                                         // header + 4 open alerts

    // Overview: KPI cards (the At-risk card is the tab's number, red) and one small chart per category
    await byId(page, 'analytics-tab-overview').click()
    await expect(byId(page, 'analytics-stat-students')).toHaveText('4')
    await expect(byId(page, 'analytics-stat-at-risk')).toHaveText('3')
    await expect(byId(page, 'analytics-kpi-at-risk')).toContainText('students with open alerts')
    await expect(byId(page, 'analytics-kpi-at-risk')).toHaveCSS('background-color', 'rgb(254, 242, 242)')
    await expect(byId(page, 'analytics-stat-sessions')).toHaveText('4')
    await expect(byId(page, 'analytics-stat-attendance')).toHaveText('73.3%')
    await expect(byId(page, 'analytics-stat-quiz-average')).toHaveText('75%')
    for (const tab of ['attendance', 'participation', 'quizzes', 'students']) {
      await expect(byId(page, `analytics-card-${tab}`)).toBeVisible()
    }
    await expect(byId(page, 'analytics-standing-at_risk')).toContainText('3')
    await expect(byId(page, 'analytics-standing')).toHaveAttribute('aria-label', /On track \d+, Needs attention \d+, At risk 3/)
    await noSidewaysScroll(page, 1280)
    const everything = await csv(page, 'analytics_E2E701.csv', 'Overview (everything) · Whole semester')
    expect(everything[0]).toMatch(/^Matric no,Name,Attendance rate %/)
    expect(everything).toHaveLength(5)
    expect(everything.find(l => l.startsWith('E2EA0002'))).toContain('25.0')

    // Attendance (from its overview card): line with the threshold, status donut, most absences
    await byId(page, 'analytics-card-attendance').click()
    await expect(all(page, 'analytics-card-attendance')).toHaveCount(0)       // the tab opened
    const attChart = byId(page, 'analytics-att-chart')
    await expect(attChart).toHaveAttribute('aria-label', /100%.*75%.*66\.7%.*50%.*Minimum 80%/)
    for (const v of ['100%', '75%', '66.7%', '50%']) await expect(attChart).toContainText(v)
    await expect(byId(page, 'analytics-att-split-present')).toContainText('10')
    await expect(byId(page, 'analytics-att-split-late')).toContainText('1')
    await expect(byId(page, 'analytics-att-split-excused')).toContainText('1')
    await expect(byId(page, 'analytics-att-split-absent')).toContainText('4')
    await expect(all(page, 'analytics-absent-student').first()).toContainText('E2E Analytics Bala')
    await expect(all(page, 'analytics-absent-student').first()).toContainText('3 absent')
    const att = await csv(page, 'analytics_E2E701_attendance.csv')
    expect(att[0]).toBe('Date,Class type,Class,Present,Late,Excused,Absent,Attendance rate %')
    expect(att).toHaveLength(5)

    // Participation: engagement line, quietest classes, questions and "I don't understand"
    await byId(page, 'analytics-tab-participation').click()
    await expect(byId(page, 'analytics-part-chart')).toHaveAttribute('aria-label', /Participation per student/)
    await expect(all(page, 'analytics-part-session')).toHaveCount(4)
    await expect(byId(page, 'analytics-part-questions')).toHaveText('2 questions')
    await expect(byId(page, 'analytics-part-confusion')).toHaveText('0 "I don\'t understand"')
    await expect(all(page, 'analytics-low-session').first()).toBeVisible()
    const part = await csv(page, 'analytics_E2E701_participation.csv')
    expect(part[0]).toMatch(/^Date,Expected students,Took part/)

    // Quizzes: averages with the range, weakest topics
    await byId(page, 'analytics-tab-quizzes').click()
    const quiz = visible(all(page, 'analytics-quiz').filter({ hasText: 'E2E Analytics quiz' }))
    await expect(quiz).toContainText('75%')
    await expect(quiz).toContainText('4 took it')
    await expect(quiz).toContainText('lowest 33.3%, highest 100%')
    await expect(byId(page, 'analytics-quiz-chart')).toHaveAttribute('aria-label', /lowest 33\.3%, highest 100%/)
    await expect(visible(all(page, 'analytics-topic').filter({ hasText: 'Sorting' }))).toContainText('75%')
    const quizzes = await csv(page, 'analytics_E2E701_quizzes.csv')
    expect(quizzes.some(l => l.startsWith('Graded quiz,E2E Analytics quiz'))).toBe(true)

    // Week range: this week has no class (an empty state), the week before has one (a figure, not a chart)
    await byId(page, 'analytics-tab-attendance').click()
    await chooseRange(page, 'Week')
    await expect(byId(page, 'analytics-range-label')).toHaveText(weekLabel(new Date()))
    await expect(byId(page, 'analytics-range-next')).toHaveAttribute('aria-disabled', 'true')
    await expect(byId(page, 'analytics-att-empty')).toContainText('No finished classes in')
    await byId(page, 'analytics-range-prev').click()
    await expect(byId(page, 'analytics-range-label')).toHaveText(weekLabel(daysAgo(7)))
    await expect(byId(page, 'analytics-att-one')).toContainText('1 class so far: 50% attended')
    await expect(all(page, 'analytics-att-chart')).toHaveCount(0)
    const attWeek = await csv(page, `analytics_E2E701_attendance_${weekSpan(daysAgo(7))}.csv`,
      `Attendance · ${weekLabel(daysAgo(7))}`)
    expect(attWeek).toHaveLength(2)
    expect(attWeek[1]).toContain(ymd(daysAgo(7)))
    await byId(page, 'analytics-range-prev').click()
    await expect(byId(page, 'analytics-range-label')).toHaveText(weekLabel(daysAgo(14)))
    await expect(byId(page, 'analytics-att-one')).toContainText('66.7% attended')
    await byId(page, 'analytics-range-next').click()
    await expect(byId(page, 'analytics-range-label')).toHaveText(weekLabel(daysAgo(7)))

    // The drill-down keeps the range: Bala's one class of that week
    await byId(page, 'analytics-tab-students').click()
    await visible(all(page, 'analytics-student').filter({ hasText: 'E2E Analytics Bala' })).click()
    await expect(byId(page, 'analytics-student-range')).toHaveText(weekLabel(daysAgo(7)))
    await expect(all(page, 'analytics-student-session')).toHaveCount(1)
    await visible(page.getByLabel('Back')).click()
    await expect(byId(page, 'analytics-range-label')).toHaveText(weekLabel(daysAgo(7)))

    // Custom range: checked, then the two classes 14 and 7 days ago
    await byId(page, 'analytics-tab-attendance').click()
    await chooseRange(page, 'Custom')
    await byId(page, 'analytics-range-from').fill(ymd(daysAgo(6)))
    await byId(page, 'analytics-range-to').fill(ymd(daysAgo(15)))
    await byId(page, 'analytics-range-apply').click()
    await expect(byId(page, 'analytics-range-error')).toHaveText('The start date must not be after the end date.')
    await byId(page, 'analytics-range-from').fill(ymd(daysAgo(15)))
    await byId(page, 'analytics-range-to').fill(ymd(daysAgo(6)))
    await byId(page, 'analytics-range-apply').click()
    await expect(all(page, 'analytics-range-sheet')).toHaveCount(0)
    await expect(byId(page, 'analytics-range')).toContainText('Custom')
    await expect(byId(page, 'analytics-att-chart')).toHaveAttribute('aria-label', /rate: \d+ \w+ 66\.7%, \d+ \w+ 50%\./)
    const custom = await csv(page,
      `analytics_E2E701_attendance_${ymd(daysAgo(15)).replaceAll('-', '')}_${ymd(daysAgo(6)).replaceAll('-', '')}.csv`)
    expect(custom).toHaveLength(3)
    await chooseRange(page, 'Whole semester')
    await expect(all(page, 'analytics-range-label')).toHaveCount(0)
    await expect(byId(page, 'analytics-att-chart')).toHaveAttribute('aria-label', /100%/)

    // Students: at-risk ones first; Bala's drill-down over the whole semester
    await byId(page, 'analytics-tab-students').click()
    const rows = all(page, 'analytics-student')
    await expect(rows).toHaveCount(4)
    await expect(rows.last()).toContainText('E2E Analytics Devi')
    await expect(rows.filter({ hasText: 'E2E Analytics Aina' }).getByTestId('analytics-student-attendance')).toHaveText('66.7%')
    const studentsCsv = await csv(page, 'analytics_E2E701_students.csv')
    expect(studentsCsv).toHaveLength(5)
    await rows.filter({ hasText: 'E2E Analytics Bala' }).click()
    await expect(byId(page, 'analytics-student-range')).toHaveText('Whole semester')
    await expect(byId(page, 'analytics-student-rate')).toHaveText('25%')
    await expect(byId(page, 'analytics-student-consecutive')).toHaveText('3')
    await expect(all(page, 'analytics-student-risk')).toHaveCount(2)
    await expect(all(page, 'analytics-student-session')).toHaveCount(4)
    await expect(visible(page.getByTestId('analytics-student-quiz').filter({ hasText: 'E2E Analytics quiz' })))
      .toContainText('33.3%')
    await noSidewaysScroll(page, 1280)
    await visible(page.getByLabel('Back')).click()

    // At risk: follow up Aina's alert with a note
    await byId(page, 'analytics-tab-risk').click()
    const aina = riskStudent(page, 'E2E Analytics Aina')
    await aina.getByTestId('analytics-alert-follow').click()
    await byId(page, 'analytics-follow-save').click()
    await expect(byId(page, 'analytics-follow-error')).toHaveText('Choose what you did.')
    await byId(page, 'analytics-follow-followed_up').click()
    await byId(page, 'analytics-follow-note').fill('E2E: met after class, will attend the tutorials.')
    await byId(page, 'analytics-follow-save').click()
    await expect(all(page, 'analytics-follow-sheet')).toHaveCount(0)
    await expect(aina.getByTestId('analytics-alert-status')).toHaveText('Followed up')
    await expect(aina.getByTestId('analytics-alert-note')).toContainText('E2E: met after class')

    // Dismiss Chong's: gone from the working list (and from both counts), still in the history
    await riskStudent(page, 'E2E Analytics Chong').getByTestId('analytics-alert-follow').click()
    await byId(page, 'analytics-follow-dismissed').click()
    await byId(page, 'analytics-follow-save').click()
    await expect(all(page, 'analytics-risk-student')).toHaveCount(2)
    await expect(byId(page, 'analytics-risk-count')).toContainText('2')
    await expect(tabCount(page, 'risk')).toContainText('2')
    await byId(page, 'analytics-risk-history').click()
    await expect(riskStudent(page, 'E2E Analytics Chong').getByTestId('analytics-alert-status')).toHaveText('Dismissed')
    await byId(page, 'analytics-risk-history').click()
    await expect(all(page, 'analytics-risk-student')).toHaveCount(2)
    await byId(page, 'analytics-tab-overview').click()
    await expect(byId(page, 'analytics-stat-at-risk')).toHaveText('2')

    // Thresholds: limits checked; a lower minimum attendance takes Aina's (66.7%) rule off the Students tab
    await byId(page, 'analytics-tab-settings').click()
    await openExport(page)                                                  // the attendance report, no tab CSV
    await expect(all(page, 'analytics-export')).toHaveCount(0)
    await expect(byId(page, 'analytics-export-none')).toHaveText('This tab has nothing to export.')
    await byId(page, 'analytics-export-sheet-close').click()
    await expect(all(page, 'analytics-export-sheet')).toHaveCount(0)
    const minAtt = byId(page, 'analytics-threshold-min_attendance')
    await expect(minAtt).toHaveValue('80')
    await minAtt.fill('101')
    await byId(page, 'analytics-rules-save').click()
    await expect(byId(page, 'analytics-rules-form-error')).toHaveText('Minimum attendance: between 0 and 100.')
    await minAtt.fill('60')
    await byId(page, 'analytics-rules-save').click()
    await expect(visible(page.getByText(/^Thresholds saved\./))).toBeVisible()
    await byId(page, 'analytics-tab-students').click()
    await expect(all(page, 'analytics-student').filter({ hasText: 'E2E Analytics Aina' })
      .getByTestId('analytics-student-rule')).toHaveCount(0)
    await byId(page, 'analytics-tab-attendance').click()
    await expect(byId(page, 'analytics-att-chart')).toHaveAttribute('aria-label', /Minimum 60%/)
    await byId(page, 'analytics-tab-settings').click()
    await expect(byId(page, 'analytics-threshold-min_attendance')).toHaveValue('60')

    await noSidewaysScroll(page, 1280)
    expect(errors).toEqual([])
  })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('overview, tabs, sparse states, at-risk list and a student fit the phone', async ({ page }) => {
    test.setTimeout(180_000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)
    await visible(page.getByRole('tab', { name: 'Analytics' }).or(page.getByRole('link', { name: 'Analytics' }))).click()
    await chooseClass(page)
    await expect(byId(page, 'analytics-stat-students')).toHaveText('4')
    await expect(byId(page, 'analytics-stat-at-risk')).toHaveText(/^\d+$/)
    expect(await byId(page, 'analytics-stat-at-risk').textContent())
      .toBe((await byId(page, 'analytics-tab-risk').textContent()).replace(/\D/g, ''))
    await expect(byId(page, 'analytics-card-attendance')).toBeVisible()
    await noSidewaysScroll(page, 390)

    for (const tab of ['attendance', 'participation', 'quizzes']) {
      await byId(page, `analytics-tab-${tab}`).click()
      await noSidewaysScroll(page, 390)
    }
    await byId(page, 'analytics-tab-attendance').click()
    await expect(byId(page, 'analytics-att-chart')).toBeVisible()
    const chart = await byId(page, 'analytics-att-chart').boundingBox()
    expect(chart.x + chart.width).toBeLessThanOrEqual(390)
    // The Export sheet fits the phone and downloads this tab
    await openExport(page)
    const sheet = await byId(page, 'analytics-export-sheet').boundingBox()
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(390)
    await byId(page, 'analytics-export-sheet-close').click()
    const attCsv = await csv(page, 'analytics_E2E701_attendance.csv', 'Attendance · Whole semester')
    expect(attCsv[0]).toBe('Date,Class type,Class,Present,Late,Excused,Absent,Attendance rate %')

    // Sparse data: a week with one class shows a figure; a range with nothing offers the whole semester
    await chooseRange(page, 'Week')
    await byId(page, 'analytics-range-prev').click()
    await expect(byId(page, 'analytics-att-one')).toContainText('1 class so far')
    await noSidewaysScroll(page, 390)
    await byId(page, 'analytics-tab-overview').click()
    await chooseRange(page, 'Custom')
    await byId(page, 'analytics-range-from').fill('2020-01-01')
    await byId(page, 'analytics-range-to').fill('2020-01-31')
    await byId(page, 'analytics-range-apply').click()
    await expect(byId(page, 'analytics-empty')).toContainText('No classes or quizzes in 1–31 Jan')
    await expect(all(page, 'analytics-card-attendance')).toHaveCount(0)      // no empty chart cards
    await byId(page, 'analytics-show-semester').click()
    await expect(byId(page, 'analytics-range')).toContainText('Whole semester')
    await expect(byId(page, 'analytics-card-attendance')).toBeVisible()

    await byId(page, 'analytics-tab-risk').click()
    await expect(riskStudent(page, 'E2E Analytics Bala')).toBeVisible()
    await noSidewaysScroll(page, 390)
    for (const card of await all(page, 'analytics-risk-student').all()) {
      const box = await card.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }

    await byId(page, 'analytics-tab-students').click()
    await visible(all(page, 'analytics-student').filter({ hasText: 'E2E Analytics Bala' })).click()
    await expect(byId(page, 'analytics-student-rate')).toHaveText('25%')
    await noSidewaysScroll(page, 390)
    await visible(page.getByLabel('Back')).click()

    // Thresholds fit and save on the phone too (its own value, so this test also runs alone)
    await byId(page, 'analytics-tab-settings').click()
    await byId(page, 'analytics-threshold-min_attendance').fill('70')
    await byId(page, 'analytics-rules-save').click()
    await expect(visible(page.getByText(/^Thresholds saved\./))).toBeVisible()
    await byId(page, 'analytics-tab-overview').click()
    await byId(page, 'analytics-tab-settings').click()
    await expect(byId(page, 'analytics-threshold-min_attendance')).toHaveValue('70')
    await noSidewaysScroll(page, 390)
    expect(errors).toEqual([])
  })
})
