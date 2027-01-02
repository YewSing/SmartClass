// Lecturer quiz authoring in the browser (FR-601–FR-606), on the one-page Create quiz
// page: the lecturer opens "Draft with AI", picks the class, writes a
// message, sees the details read from it and the draft questions with their topic, source and
// "From material" / "Extended" labels, edits, reorders, regenerates, changes the draft with AI, adds and
// approves questions, changes a detail and publishes. The backend runs with LLM_FAKE=1, whose quiz replies come from app/services/quiz/fake.py
// (settings read from the prompt, questions citing the first passage); retrieval is real, over one
// synthetic material that backend/scripts/e2e_quiz.py indexes into WIA0000 and removes again afterwards,
// with every "E2E ..." quiz and the notifications its publishing sent.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const script = (action) =>
  execFileSync('python', ['scripts/e2e_quiz.py', action, '--course', 'WIA0000'], { cwd: BACKEND, stdio: 'pipe' })

const API = `http://127.0.0.1:${Number(process.env.E2E_WEB_API_PORT || 8001)}`
const visible = (locator) => locator.filter({ visible: true }).first()
// The signed-in lecturer's token and WIA0000's id, to read back what was saved
const token = (page) => page.evaluate(() => window.localStorage.getItem('token'))
const courseId = async (page) => {
  const list = await (await page.request.get(`${API}/lecturer/assistant/courses`, {
    headers: { Authorization: `Bearer ${await token(page)}` } })).json()
  return list.find(c => c.code === 'WIA0000').course_id
}
const all = (page, id) => page.getByTestId(id).filter({ visible: true })
const PROMPT = 'Game quiz, 3 MCQ and 1 short-answer on E2E boundary values, 20 seconds per question'

test.beforeAll(() => { script('seed') })
test.afterAll(() => { script('teardown') })

async function login(page) {
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()
}

// The Quiz tab, Create quiz, then "Draft with AI" on WIA0000 from `prompt`
async function draft(page, openTab, prompt) {
  await openTab()
  await expect(visible(page.getByTestId('quiz-drafts'))).toBeVisible()
  await visible(page.getByTestId('quiz-new')).click()
  await expect(visible(page.getByTestId('quiz-no-questions'))).toBeVisible()
  await expect(visible(page.getByTestId('quiz-publish'))).toBeDisabled()
  await visible(page.getByTestId('quiz-generate')).click()
  await visible(page.getByTestId('quiz-ai-course-WIA0000')).click()
  await visible(page.getByTestId('quiz-prompt')).fill(prompt)
  await visible(page.getByTestId('quiz-ai-go')).click()
  await expect(visible(page.getByTestId('quiz-drafted-note'))).toBeVisible()
  await expect(visible(page.getByText(/^WIA0000 · /))).toBeVisible()
}

// Open WIA0000's own quiz page (published, scheduled and closed quizzes; drafts are only under Draft)
async function openCourse(page) {
  await visible(page.getByTestId('quiz-course-WIA0000')).click()
}

const texts = async (page) => all(page, 'quiz-q-text').allTextContents()

async function noSidewaysScroll(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

test.describe('at 1280 px', () => {
  test('prompt → filled settings and labelled draft → edit, reorder, regenerate, refine, add, approve → publish',
    async ({ page }) => {
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await login(page)
      await draft(page, () => page.getByTestId('sidenav-Quiz').click(), PROMPT)

      // The details read from the prompt (FR-601): title, a live game, 20 s per question, speed bonus on
      await expect(visible(page.getByTestId('quiz-title'))).toHaveValue('E2e boundary values quiz')
      await expect(visible(page.getByTestId('quiz-type-game'))).toHaveAttribute('aria-checked', 'true')
      await expect(visible(page.getByText('Seconds per question', { exact: true }))).toBeVisible()
      await expect(visible(page.getByTestId('quiz-timelimit'))).toHaveValue('20')
      await expect(visible(page.getByTestId('quiz-speed')).locator('input')).toBeChecked()

      // 3 multiple-choice + 1 short answer, each with topic, source and origin (FR-602, FR-603), none approved
      const cards = all(page, 'quiz-question')
      await expect(cards).toHaveCount(4)
      await expect(all(page, 'quiz-q-origin')).toHaveText(['From material', 'From material', 'Extended', 'From material'])
      await expect(all(page, 'quiz-q-topic')).toHaveText(Array(4).fill('E2e boundary values'))
      await expect(all(page, 'quiz-q-source')).toHaveCount(4)
      await expect(all(page, 'quiz-q-source').first()).toContainText(' · page ')
      await expect(all(page, 'quiz-q-answer')).toHaveCount(3)          // the correct option of each MCQ
      await expect(all(page, 'quiz-q-suggested')).toHaveCount(1)
      await expect(visible(page.getByTestId('quiz-approved-count'))).toContainText('0 of 4 approved')
      await expect(visible(page.getByTestId('quiz-publish'))).toBeDisabled()
      await expect(visible(page.getByTestId('quiz-publish-hint'))).toHaveText('Approve at least one question above before publishing.')

      // Edit question 1's text and correct option
      await cards.nth(0).getByTestId('quiz-q-edit').click()
      await expect(visible(page.getByTestId('quiz-question-sheet'))).toBeVisible()
      await visible(page.getByTestId('quiz-qe-text')).fill('E2E edited question: which value is on the edge?')
      await visible(page.getByTestId('quiz-qe-option-3')).fill('E2E the edge')
      await visible(page.getByTestId('quiz-qe-correct-3')).click()
      await visible(page.getByTestId('quiz-qe-save')).click()
      await expect(all(page, 'quiz-question-sheet')).toHaveCount(0)
      await expect(cards.nth(0).getByTestId('quiz-q-text')).toHaveText('E2E edited question: which value is on the edge?')
      await expect(cards.nth(0).getByTestId('quiz-q-answer')).toContainText('E2E the edge')
      await expect(cards.nth(0).getByTestId('quiz-q-origin')).toHaveText('From material')   // keeps its origin

      // Move it down: questions 1 and 2 swap
      const before = await texts(page)
      await cards.nth(0).getByTestId('quiz-q-down').click()
      await expect(all(page, 'quiz-q-text')).toHaveText([before[1], before[0], before[2], before[3]])
      await expect(cards.nth(0).getByTestId('quiz-q-up')).toBeDisabled()

      // Regenerate question 3 (the extended one) with an instruction: a new multiple-choice question in its place
      const third = before[2]
      await cards.nth(2).getByTestId('quiz-q-regenerate').click()
      await visible(page.getByTestId('quiz-regenerate-input')).fill('harder')
      await visible(page.getByTestId('quiz-regenerate-go')).click()
      await expect(all(page, 'quiz-regenerate-sheet')).toHaveCount(0)
      await expect(cards.nth(2).getByTestId('quiz-q-text')).not.toHaveText(third)
      await expect(cards.nth(2).getByTestId('quiz-q-answer')).toHaveCount(1)
      await expect(cards).toHaveCount(4)

      // Change the draft with AI (the same button, once there are questions): question 4 rewritten, one added (FR-604)
      const fourth = (await texts(page))[3]
      await visible(page.getByTestId('quiz-generate')).click()
      await visible(page.getByTestId('quiz-ai-mode-change')).click()
      await visible(page.getByTestId('quiz-refine-input')).fill('Make question 4 harder and add one more')
      await visible(page.getByTestId('quiz-refine-go')).click()
      await expect(all(page, 'quiz-ai-sheet')).toHaveCount(0)
      await expect(cards).toHaveCount(5)
      await expect(cards.nth(3).getByTestId('quiz-q-text')).not.toHaveText(fourth)
      await expect(cards.nth(3).getByTestId('quiz-q-suggested')).toHaveCount(1)       // still a short answer
      // Change with AI also reads quiz settings from the same natural-language request
      await visible(page.getByTestId('quiz-generate')).click()
      await visible(page.getByTestId('quiz-ai-mode-change')).click()
      await visible(page.getByTestId('quiz-refine-input'))
        .fill('Change title to E2E updated boundary quiz, shuffle questions')
      await visible(page.getByTestId('quiz-refine-go')).click()
      await expect(visible(page.getByTestId('quiz-title'))).toHaveValue('E2E updated boundary quiz')
      await expect(visible(page.getByTestId('quiz-shuffle')).locator('input')).toBeChecked()

      // "Add questions" is the default and leaves every question alone; Undo takes the new ones away again
      const five = await texts(page)
      await expect(visible(page.getByTestId('quiz-ai-done'))).toContainText('quiz details updated')
      await visible(page.getByTestId('quiz-generate')).click()
      await expect(visible(page.getByTestId('quiz-ai-mode-add'))).toHaveAttribute('aria-checked', 'true')
      await visible(page.getByTestId('quiz-refine-input')).fill('Give me 2 MCQ')
      await visible(page.getByTestId('quiz-refine-go')).click()
      await expect(cards).toHaveCount(7)
      expect((await texts(page)).slice(0, 5)).toEqual(five)
      await expect(visible(page.getByTestId('quiz-ai-done'))).toContainText('2 added')
      await visible(page.getByTestId('quiz-ai-undo')).click()
      await expect(all(page, 'quiz-q-text')).toHaveText(five)
      await expect(all(page, 'quiz-ai-done')).toHaveCount(0)
      // A request the AI finds nothing in is explained, and changes nothing
      await visible(page.getByTestId('quiz-generate')).click()
      await expect(visible(page.getByTestId('quiz-refine-input'))).toHaveValue('')
      await visible(page.getByTestId('quiz-ai-mode-change')).click()
      await visible(page.getByTestId('quiz-refine-input')).fill('Make it nicer')
      await visible(page.getByTestId('quiz-refine-go')).click()
      await expect(visible(page.getByTestId('quiz-refine-error'))).toContainText('found nothing to change')
      await visible(page.getByTestId('quiz-ai-sheet-close')).click()
      await expect(all(page, 'quiz-ai-sheet')).toHaveCount(0)
      await expect(cards).toHaveCount(5)

      // Add a short-answer question by hand: the lecturer's own, so "Extended" with no source
      await visible(page.getByTestId('quiz-add-question')).click()
      await visible(page.getByTestId('quiz-qe-type-short')).click()
      await visible(page.getByTestId('quiz-qe-save')).click()
      await expect(visible(page.getByTestId('quiz-qe-error'))).toHaveText('Write the question.')
      await visible(page.getByTestId('quiz-qe-text')).fill('E2E own question: why test boundaries?')
      await visible(page.getByTestId('quiz-qe-suggested')).fill('Errors cluster at the edges.')
      await visible(page.getByTestId('quiz-qe-topic')).fill('E2E boundaries')
      await visible(page.getByTestId('quiz-qe-save')).click()
      await expect(cards).toHaveCount(6)
      await expect(cards.nth(5).getByTestId('quiz-q-text')).toHaveText('E2E own question: why test boundaries?')
      await expect(cards.nth(5).getByTestId('quiz-q-origin')).toHaveText('Extended')
      await expect(cards.nth(5).getByTestId('quiz-q-source')).toHaveCount(0)

      // Delete it again (a second tap confirms)
      await cards.nth(5).getByTestId('quiz-q-delete').click()
      await expect(visible(page.getByTestId('quiz-q-delete-confirm'))).toBeVisible()
      await expect(cards).toHaveCount(6)
      await cards.nth(5).getByTestId('quiz-q-delete').click()
      await expect(cards).toHaveCount(5)

      // Approve one, then publishing says what is left out; approve all
      await cards.nth(0).getByTestId('quiz-q-approve').click()
      await expect(visible(page.getByTestId('quiz-approved-count'))).toContainText('1 of 5 approved')
      await expect(cards.nth(0).getByTestId('quiz-q-approve')).toContainText('Unapprove')
      await expect(visible(page.getByTestId('quiz-publish-hint')))
        .toHaveText('1 approved question will be published to the selected class; 4 not approved will be left out.')
      await expect(visible(page.getByTestId('quiz-publish'))).toBeEnabled()
      await visible(page.getByTestId('quiz-approve-all')).click()
      await expect(visible(page.getByTestId('quiz-approved-count'))).toContainText('5 of 5 approved')
      // Editing an approved question unapproves it (the server's rule), so it is checked again
      await cards.nth(1).getByTestId('quiz-q-edit').click()
      await visible(page.getByTestId('quiz-qe-topic')).fill('E2E edges')
      await visible(page.getByTestId('quiz-qe-save')).click()
      await expect(visible(page.getByTestId('quiz-approved-count'))).toContainText('4 of 5 approved')
      await cards.nth(1).getByTestId('quiz-q-approve').click()
      await expect(visible(page.getByTestId('quiz-approved-count'))).toContainText('5 of 5 approved')

      // Change the details: a game has no whole-quiz timer; a wrong time is refused, a right one is saved on publish
      await expect(all(page, 'quiz-mode-quiz')).toHaveCount(0)                    // a game times each question
      await visible(page.getByTestId('quiz-timelimit')).fill('2')
      await visible(page.getByTestId('quiz-speed')).click()
      await expect(visible(page.getByTestId('quiz-publish-hint')))
        .toHaveText('5 approved questions will be published to the selected class.')
      await visible(page.getByTestId('quiz-publish')).click()
      await expect(visible(page.getByTestId('quiz-finish-error'))).toContainText('5 to 600 seconds')
      await expect(visible(page.getByTestId('quiz-publish'))).toBeVisible()      // still here, nothing published
      await visible(page.getByTestId('quiz-timelimit')).fill('30')
      await noSidewaysScroll(page, 1280)

      // No closing time yet: publishing is refused; a day alone means the end of that day
      await visible(page.getByTestId('quiz-publish')).click()
      await expect(visible(page.getByTestId('quiz-finish-error'))).toHaveText('Set a closing time before publishing.')
      await expect(visible(page.getByTestId('quiz-closes-error'))).toHaveText('Needed to publish')
      await visible(page.getByTestId('quiz-closes')).fill('1 Jan 2031')
      await visible(page.getByTestId('quiz-title')).click()
      await expect(visible(page.getByTestId('quiz-closes'))).toHaveValue('2031-01-01 23:59')

      // Publish: the game opens on its host page
      await visible(page.getByTestId('quiz-publish')).click()
      await expect(visible(page.getByText('Quiz published to 1 class. Students were notified.'))).toBeVisible()
      await expect(visible(page.getByTestId('game-start-card'))).toBeVisible()

      // The course's list shows it open, with the saved timer; it is no longer a draft
      await visible(page.getByLabel('Back')).click()
      await openCourse(page)
      await visible(page.getByTestId('quiz-type-game')).click()
      const row = visible(all(page, 'quiz-row').filter({ hasText: 'E2E updated boundary quiz' }))
      await expect(row.getByTestId('quiz-row-status')).toHaveText('Open')
      await expect(row).toContainText('5 questions · 30 s each · live game')
      const quiz = await (await page.request.get(`${API}/lecturer/quizzes?course_id=${await courseId(page)}`, {
        headers: { Authorization: `Bearer ${await token(page)}` } })).json()
      const saved = quiz.quizzes.find(q => q.title === 'E2E updated boundary quiz')
      expect([saved.status, saved.timer_seconds, saved.speed_bonus]).toEqual(['published', 30, false])
      expect(errors).toEqual([])
    })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Quiz bottom tab drafts a graded quiz, saves it as a draft and deletes it from Drafts; it fits the phone', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)
    await draft(page,
      () => visible(page.getByRole('tab', { name: 'Quiz' }).or(page.getByRole('link', { name: 'Quiz' }))).click(),
      'Graded quiz, 2 questions on E2E partitions, only the material, 10 minutes')
    await expect(visible(page.getByTestId('quiz-title'))).toHaveValue('E2e partitions quiz')
    await expect(visible(page.getByTestId('quiz-type-graded'))).toHaveAttribute('aria-checked', 'true')
    await expect(visible(page.getByText('Time limit (min)', { exact: true }))).toBeVisible()
    await expect(visible(page.getByTestId('quiz-timelimit'))).toHaveValue('10')
    await expect(visible(page.getByTestId('quiz-release-marks'))).toBeVisible()
    await expect(all(page, 'quiz-q-origin')).toHaveText(['From material', 'From material'])
    const opens = visible(page.getByTestId('quiz-opens'))
    await expect(all(page, 'quiz-ai-sheet')).toHaveCount(0)      // closing, the sheet still holds the focus
    await opens.pressSequentially('31/12/2030')
    await expect(opens).toHaveValue('31/12/2030')
    await opens.pressSequentially(' 08:00')
    await expect(opens).toHaveValue('2030-12-31 08:00')
    await visible(page.getByTestId('quiz-closes')).pressSequentially('2030-12-31T09:00')
    await expect(visible(page.getByTestId('quiz-closes'))).toHaveValue('2030-12-31 09:00')
    await opens.fill('2027-05-01 08:00')                   // a six-row month
    // The calendar button opens the browser's own picker, which holds the field's time and writes back to it
    await visible(page.getByTestId('quiz-opens-calendar')).click()
    const native = page.getByTestId('quiz-opens-native')
    await expect(native).toHaveValue('2027-05-01T08:00')
    await native.fill('2027-05-01T09:35')
    await expect(opens).toHaveValue('2027-05-01 09:35')
    // Other ways of writing a date become that format; an unreadable one says which to use
    await opens.fill('2/5/2027 9am')
    await visible(page.getByTestId('quiz-title')).click()
    await expect(opens).toHaveValue('2027-05-02 09:00')
    await opens.fill('whenever')
    await visible(page.getByTestId('quiz-title')).click()
    await expect(visible(page.getByTestId('quiz-opens-error'))).toHaveText('Use YYYY-MM-DD HH:MM')
    await opens.fill('2027-05-01 09:35')
    await noSidewaysScroll(page, 390)
    for (const card of await all(page, 'quiz-question').all()) {
      const box = await card.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }

    // Save as draft: back on the Quiz page, the Draft list has it
    await visible(page.getByTestId('quiz-save-draft')).click()
    await expect(visible(page.getByTestId('quiz-drafts'))).toBeVisible()
    await visible(page.getByTestId('quiz-drafts')).click()
    const saved = visible(all(page, 'quiz-draft-row').filter({ hasText: 'E2e partitions quiz' }))
    await expect(saved).toContainText('2 questions · 0 approved · WIA0000')
    await expect(saved.getByTestId('quiz-draft-publish')).toHaveAttribute('aria-disabled', 'true')   // nothing approved

    // A draft is not on the course's page, only under Draft
    await visible(page.getByTestId('quiz-drafts-sheet-close')).click()
    await openCourse(page)
    await expect(visible(page.getByTestId('quiz-filter-all'))).toBeVisible()
    await expect(all(page, 'quiz-row').filter({ hasText: 'E2e partitions quiz' })).toHaveCount(0)
    await visible(page.getByLabel('Back')).click()
    await visible(page.getByTestId('quiz-drafts')).click()

    // Open it from there and delete it (a second tap confirms); the list no longer has it
    await saved.getByText('E2e partitions quiz').click()
    await expect(visible(page.getByTestId('quiz-title'))).toHaveValue('E2e partitions quiz')
    await visible(page.getByTestId('quiz-delete')).click()
    await expect(visible(page.getByTestId('quiz-delete'))).toContainText('Tap again to delete this quiz')
    await visible(page.getByTestId('quiz-delete')).click()
    await expect(visible(page.getByTestId('quiz-new'))).toBeVisible()
    await visible(page.getByTestId('quiz-drafts')).click()
    await expect(all(page, 'quiz-draft-row').filter({ hasText: 'E2e partitions quiz' })).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
