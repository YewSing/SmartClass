// Lecturer quiz results and short-answer review (plan-shino.md S53; FR-617–FR-619), on the live results
// page of Shino's shino-new layout (2026-12-10): numbers strip on top, Student attempts / Questions tabs.
// backend/scripts/e2e_quiz_results.py publishes the graded quiz "E2E Results quiz" in WIA0000 (two
// multiple choice, one short answer), three students take it through the real API (3/3; 1/2 right with a
// half-right short answer; 0/3) and it is closed. The backend's LLM_FAKE grader marks the short answers a
// few seconds later and flags the half-right one. The lecturer opens the results: submissions, average,
// highest/lowest, the distribution, the most-missed question, each question's correct rate; re-scores
// the flagged answer with feedback; and releases marks, then marks and answers. What each student sees
// of their result is read through the real student API after every release. Teardown removes the quiz.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const API = `http://127.0.0.1:${Number(process.env.E2E_WEB_API_PORT || 8001)}`
const script = (...args) =>
  execFileSync('python', ['scripts/e2e_quiz_results.py', ...args, '--course', 'WIA0000'], { cwd: BACKEND, stdio: 'pipe' }).toString()

const visible = (locator) => locator.filter({ visible: true }).first()
const all = (page, id) => page.getByTestId(id).filter({ visible: true })
const byId = (page, id) => visible(page.getByTestId(id))

let seeded = null

test.beforeAll(() => {
  const out = script('seed', '--api', API).trim().split('\n').pop()
  seeded = JSON.parse(out)
})
test.afterAll(() => { script('teardown') })

async function resultOf(student) {
  const res = await fetch(`${API}/student/me/quizzes/${seeded.quiz_id}/result`, {
    headers: { Authorization: `Bearer ${student.token}` },
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`result: ${res.status} ${JSON.stringify(data)}`)
  return data
}

async function login(page) {
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(byId(page, 'home-class-card')).toBeVisible()
}

async function openResults(page, openTab) {
  await openTab()
  await expect(byId(page, 'quiz-new')).toBeVisible()
  await byId(page, 'quiz-course-WIA0000').click()                // the course's own quiz page
  const row = visible(all(page, 'quiz-row').filter({ hasText: 'E2E Results quiz' }))
  await expect(row.getByTestId('quiz-row-status')).toHaveText('Closed')
  await row.click()                                              // a graded quiz opens on its live results
  await expect(byId(page, 'results-summary')).toBeVisible()
  await expect(byId(page, 'quiz-status')).toHaveText('Closed')
  await expect(all(page, 'quiz-close')).toHaveCount(0)           // closed already
  await expect(all(page, 'quiz-unpublish')).toHaveCount(0)       // it has submissions
}

async function noSidewaysScroll(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

test.describe.configure({ mode: 'serial' })

test.describe('at 1280 px', () => {
  test('results → flagged short answer re-scored with feedback → marks, then marks and answers released', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const [top, half, none] = seeded.students
    await login(page)
    await openResults(page, () => page.getByTestId('sidenav-Quiz').click())

    // The short answers are marked by the (fake) AI, which flags the half-right one; the page looks again until then
    await expect(byId(page, 'results-stat-needs-review')).toHaveText('1', { timeout: 90_000 })
    await expect(byId(page, 'results-stat-submitted')).toHaveText(/^3 of \d+$/)
    await expect(byId(page, 'results-stat-in-progress')).toHaveText('0')
    await expect(byId(page, 'results-stat-average')).toHaveText('50%')
    await expect(byId(page, 'results-stat-highest')).toHaveText('3 / 3')
    await expect(byId(page, 'results-stat-lowest')).toHaveText('0 / 3')
    await expect(all(page, 'results-stat-not-submitted')).toHaveCount(0)

    // The Questions tab: distribution, most missed, each question with its correct rate and options
    await byId(page, 'results-tab-questions').click()
    await expect(all(page, 'results-band')).toHaveCount(10)
    for (const label of ['0–10%: 1', '50–60%: 1', '90–100%: 1', '10–20%: 0']) {
      await expect(page.getByLabel(label, { exact: true }).filter({ visible: true })).toHaveCount(1)
    }
    await expect(all(page, 'results-question-row')).toHaveCount(3)
    await expect(all(page, 'results-question-row-rate')).toHaveText(['67%', '33%', '67%'])
    await expect(all(page, 'results-missed-row').first()).toContainText('Which technique splits inputs')
    await expect(all(page, 'results-missed-row-rate').first()).toHaveText('33%')
    await expect(all(page, 'results-question-row').nth(1)).toContainText('1 chose')

    // Student attempts: All 3, Graded 2, Needs review 1 (the half-right short answer)
    await byId(page, 'results-tab-attempts').click()
    await expect(byId(page, 'results-attempts-all')).toHaveText('All (3)')
    await expect(byId(page, 'results-attempts-graded')).toHaveText('Graded (2)')
    await expect(byId(page, 'results-attempts-needs_review')).toHaveText('Needs review (1)')
    await expect(all(page, 'results-submission')).toHaveCount(3)
    await byId(page, 'results-attempts-needs_review').click()
    await expect(all(page, 'results-submission')).toHaveCount(1)
    const halfRow = visible(all(page, 'results-submission').filter({ hasText: half.name }))
    await expect(halfRow).toContainText('Needs review')
    await expect(halfRow).toContainText('1.5 / 3 · 50%')

    // Nothing is out yet: students see neither marks nor answers
    await byId(page, 'results-release-open').click()
    await expect(byId(page, 'results-release-text')).toHaveText('Students see nothing of their result yet.')
    await expect(byId(page, 'results-release-save')).toHaveAttribute('aria-disabled', 'true')
    let r = await resultOf(half)
    expect([r.released_at, r.marks, r.questions]).toEqual([null, null, null])
    // Release the marks only
    await byId(page, 'results-release-choice-marks').click()
    await byId(page, 'results-release-save').click()
    await expect(byId(page, 'results-release-text')).toHaveText('Students now see their marks.')
    r = await resultOf(half)
    expect(r.marks.score).toBe(1.5)
    expect(r.questions).toBeNull()                                   // the answers are still hidden
    await byId(page, 'results-release-close').click()

    // Open the student: their flagged answer, with the AI's score and reason
    await halfRow.click()
    const sheet = byId(page, 'results-student-sheet')
    const flagged = sheet.getByTestId('results-answer')
    await expect(flagged).toHaveCount(1)
    await expect(flagged.getByTestId('results-answer-text')).toHaveText('Testing of the whole system')
    await expect(flagged.getByTestId('results-answer-state')).toHaveText('Check this')
    await expect(flagged.getByTestId('results-answer-score')).toHaveText('0.5 / 1')
    await expect(flagged.getByTestId('results-answer-reason')).toContainText('part of the suggested answer')

    // Re-score it: feedback is required
    await flagged.getByTestId('results-answer-rescore').click()
    await expect(byId(page, 'results-score-sheet')).toBeVisible()
    await byId(page, 'results-score-save').click()
    await expect(byId(page, 'results-score-error')).toHaveText('Write feedback for the student.')
    await byId(page, 'results-score-1').click()
    await byId(page, 'results-score-feedback').fill('E2E: the whole system is system testing; unit testing is right.')
    await byId(page, 'results-score-save').click()
    await expect(all(page, 'results-score-sheet')).toHaveCount(0)
    // the answer in the student's sheet now shows the lecturer's score and feedback
    await expect(flagged.getByTestId('results-answer-state')).toHaveText('Marked')
    await expect(flagged.getByTestId('results-answer-score')).toHaveText('1 / 1')
    await expect(flagged.getByTestId('results-answer-feedback')).toContainText('unit testing is right')
    await expect(flagged).toContainText('Changed by you')
    await byId(page, 'results-student-sheet-close').click()

    // Nobody needs review now; the averages count the new mark
    await expect(byId(page, 'results-stat-needs-review')).toHaveText('0')
    await expect(byId(page, 'results-attempts-graded')).toHaveText('Graded (3)')
    await expect(byId(page, 'results-stat-average')).toHaveText('56%')      // (3 + 2 + 0) / 9
    await byId(page, 'results-attempts-all').click()
    await expect(visible(all(page, 'results-submission').filter({ hasText: half.name }))).toContainText('2 / 3 · 67%')

    // Now marks and answers: the student sees the right answers and the feedback
    await byId(page, 'results-release-open').click()
    await byId(page, 'results-release-choice-both').click()
    await byId(page, 'results-release-save').click()
    await expect(byId(page, 'results-release-text')).toHaveText('Students now see their marks and answers.')
    await byId(page, 'results-release-close').click()
    r = await resultOf(half)
    expect(r.marks.score).toBe(2)
    expect(r.questions.map(q => q.correct)).toEqual([true, false, true])
    expect(r.questions[2].feedback).toContain('unit testing is right')
    expect((await resultOf(top)).marks.score).toBe(3)
    expect((await resultOf(none)).marks.score).toBe(0)

    await noSidewaysScroll(page, 1280)
    expect(errors).toEqual([])
  })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the results open from the Quiz tab and fit the phone', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)
    await openResults(page,
      () => visible(page.getByRole('tab', { name: 'Quiz' }).or(page.getByRole('link', { name: 'Quiz' }))).click())
    await expect(byId(page, 'results-stat-average')).toHaveText('56%')
    await expect(all(page, 'results-submission')).toHaveCount(3)
    await noSidewaysScroll(page, 390)
    for (const row of await all(page, 'results-submission').all()) {
      const box = await row.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }
    await byId(page, 'results-release-open').click()
    await expect(byId(page, 'results-release-text')).toHaveText('Students now see their marks and answers.')
    await byId(page, 'results-release-close').click()
    await byId(page, 'results-tab-questions').click()
    await expect(all(page, 'results-question-row')).toHaveCount(3)
    await noSidewaysScroll(page, 390)
    expect(errors).toEqual([])
  })
})
