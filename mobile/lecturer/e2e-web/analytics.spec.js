// Lecturer learning analytics (plan-shino.md S66; FR-703, FR-704, FR-707, FR-709, FR-712).
// backend/scripts/e2e_analytics.py builds the course E2E701 taught by devlecturer: four students, four finished
// classes (Aina 66.7% attendance; Bala 25% and 3 absences in a row; Chong stopped taking part; Devi fine), one
// graded quiz (average 75%, topic "Sorting" 75%) and the S64 evaluation, so 3 students / 4 alerts are at risk
// and devlecturer has the at-risk notifications. The lecturer opens a notification → the course's at-risk list,
// reads the overview charts, downloads the analytics CSV, drills into a student, follows up / dismisses alerts
// and changes a threshold. Then the same at phone width. Teardown removes the course.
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

async function noSidewaysScroll(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

const riskStudent = (page, name) => visible(all(page, 'analytics-risk-student').filter({ hasText: name }))

test.describe.configure({ mode: 'serial' })

test.describe('at 1280 px', () => {
  test('notification → at-risk list, overview, CSV, drill-down, follow-up and thresholds', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)

    // The at-risk notification opens this course's at-risk list
    await byId(page, 'notif-bell').click()
    const note = visible(all(page, 'notif-item').filter({ hasText: 'E2E Analytics Bala' }))
    await expect(note).toContainText('Student at risk in E2E701')
    await note.click()
    await expect(byId(page, 'analytics-class')).toContainText(CLASS)
    await expect(all(page, 'analytics-risk-student')).toHaveCount(3)
    await expect(all(page, 'analytics-alert')).toHaveCount(4)
    const bala = riskStudent(page, 'E2E Analytics Bala')
    await expect(bala.getByTestId('analytics-alert')).toHaveCount(2)
    await expect(bala).toContainText('Low attendance')
    await expect(bala).toContainText('Consecutive absences')
    await expect(bala.getByTestId('analytics-alert-status').first()).toHaveText('New')

    // Overview: figures, both charts, the quiz and its topic
    await byId(page, 'analytics-tab-overview').click()
    await expect(byId(page, 'analytics-stat-students')).toHaveText('4')
    await expect(byId(page, 'analytics-stat-at-risk')).toHaveText('3')
    await expect(byId(page, 'analytics-stat-sessions')).toHaveText('4')
    await expect(byId(page, 'analytics-stat-quiz-average')).toHaveText('75%')
    await expect(all(page, 'analytics-att-bar')).toHaveCount(4)
    for (const v of ['100%', '75%', '66.7%', '50%']) {
      await expect(all(page, 'analytics-att-bar').filter({ hasText: v })).toHaveCount(1)
    }
    await expect(all(page, 'analytics-part-bar')).toHaveCount(4)
    const quiz = visible(all(page, 'analytics-quiz').filter({ hasText: 'E2E Analytics quiz' }))
    await expect(quiz.getByTestId('analytics-quiz-average')).toHaveText('75%')
    await expect(quiz).toContainText('4 took it')
    const topic = visible(all(page, 'analytics-topic').filter({ hasText: 'Sorting' }))
    await expect(topic.getByTestId('analytics-topic-rate')).toHaveText('75%')
    await noSidewaysScroll(page, 1280)

    // The analytics CSV: one row per student
    const [download] = await Promise.all([page.waitForEvent('download'), byId(page, 'analytics-export').click()])
    expect(download.suggestedFilename()).toBe('analytics_E2E701.csv')
    const csv = fs.readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/)
    expect(csv[0]).toMatch(/^Matric no,Name,Attendance rate %/)
    expect(csv).toHaveLength(5)
    expect(csv.find(l => l.startsWith('E2EA0002'))).toContain('25.0')

    // Students: at-risk ones first; Bala's drill-down
    await byId(page, 'analytics-tab-students').click()
    const rows = all(page, 'analytics-student')
    await expect(rows).toHaveCount(4)
    await expect(rows.last()).toContainText('E2E Analytics Devi')
    await expect(rows.filter({ hasText: 'E2E Analytics Aina' }).getByTestId('analytics-student-attendance')).toHaveText('66.7%')
    await rows.filter({ hasText: 'E2E Analytics Bala' }).click()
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

    // Dismiss Chong's: gone from the working list, still in the history
    await riskStudent(page, 'E2E Analytics Chong').getByTestId('analytics-alert-follow').click()
    await byId(page, 'analytics-follow-dismissed').click()
    await byId(page, 'analytics-follow-save').click()
    await expect(all(page, 'analytics-risk-student')).toHaveCount(2)
    await byId(page, 'analytics-risk-history').click()
    await expect(riskStudent(page, 'E2E Analytics Chong').getByTestId('analytics-alert-status')).toHaveText('Dismissed')
    await byId(page, 'analytics-risk-history').click()
    await expect(all(page, 'analytics-risk-student')).toHaveCount(2)

    // Thresholds: limits checked, a lower minimum attendance takes Aina (66.7%) off the class view
    await byId(page, 'analytics-tab-settings').click()
    const minAtt = byId(page, 'analytics-threshold-min_attendance')
    await expect(minAtt).toHaveValue('80')
    await minAtt.fill('101')
    await byId(page, 'analytics-rules-save').click()
    await expect(byId(page, 'analytics-rules-form-error')).toHaveText('Minimum attendance: between 0 and 100.')
    await minAtt.fill('60')
    await byId(page, 'analytics-rules-save').click()
    await expect(visible(page.getByText(/^Thresholds saved\./))).toBeVisible()
    await byId(page, 'analytics-tab-overview').click()
    await expect(byId(page, 'analytics-stat-at-risk')).toHaveText('2')
    await byId(page, 'analytics-tab-settings').click()
    await expect(byId(page, 'analytics-threshold-min_attendance')).toHaveValue('60')

    await noSidewaysScroll(page, 1280)
    expect(errors).toEqual([])
  })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('overview, at-risk list and a student fit the phone', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)
    await visible(page.getByRole('tab', { name: 'Analytics' }).or(page.getByRole('link', { name: 'Analytics' }))).click()
    await chooseClass(page)
    await expect(byId(page, 'analytics-stat-students')).toHaveText('4')
    await expect(all(page, 'analytics-att-bar')).toHaveCount(4)
    await noSidewaysScroll(page, 390)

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
