// Lecturer quiz authoring in the browser (plan-shino.md S50, FR-601–FR-606): the lecturer writes a prompt,
// sees the settings read from it and the draft questions with their topic, source and "From material" /
// "Extended" labels, edits, reorders, regenerates, refines, adds and approves questions, changes a setting
// and publishes. The backend runs with LLM_FAKE=1, whose quiz replies come from app/services/quiz/fake.py
// (settings read from the prompt, questions citing the first passage); retrieval is real, over one
// synthetic material that backend/scripts/e2e_quiz.py indexes into WIA0000 and removes again afterwards,
// with every "E2E ..." quiz and the notifications its publishing sent.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const script = (action) =>
  execFileSync('python', ['scripts/e2e_quiz.py', action, '--course', 'WIA0000'], { cwd: BACKEND, stdio: 'pipe' })

const visible = (locator) => locator.filter({ visible: true }).first()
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

// The Quiz tab on WIA0000, then a new AI draft from `prompt`
async function draft(page, openTab, prompt) {
  await openTab()
  await expect(visible(page.getByText('Quizzes', { exact: true }))).toBeVisible()
  await expect(visible(page.getByTestId('quiz-new'))).toBeVisible()
  const pill = all(page, 'quiz-course-WIA0000')
  if (await pill.count()) await pill.first().click()
  await expect(visible(page.getByText(/^WIA0000 · /))).toBeVisible()
  await visible(page.getByTestId('quiz-new')).click()
  await visible(page.getByTestId('quiz-prompt')).fill(prompt)
  await visible(page.getByTestId('quiz-generate')).click()
  await expect(visible(page.getByTestId('quiz-drafted-note'))).toBeVisible()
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

      // The settings read from the prompt (FR-601)
      await expect(visible(page.getByText('E2e boundary values quiz', { exact: true }))).toBeVisible()
      await expect(visible(page.getByTestId('quiz-status'))).toHaveText('Draft')
      await expect(visible(page.getByTestId('quiz-set-type'))).toHaveText('Live game')
      await expect(visible(page.getByTestId('quiz-set-timer'))).toHaveText('20 s per question')
      await expect(visible(page.getByTestId('quiz-set-speed'))).toHaveText('On')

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
      await expect(visible(page.getByTestId('quiz-publish-hint'))).toHaveText('Approve at least one question to publish.')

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

      // Refine with a further prompt: question 4 rewritten, one added (FR-604)
      const fourth = (await texts(page))[3]
      await visible(page.getByTestId('quiz-refine-input')).fill('Make question 4 harder and add one more')
      await visible(page.getByTestId('quiz-refine-go')).click()
      await expect(cards).toHaveCount(5)
      await expect(cards.nth(3).getByTestId('quiz-q-text')).not.toHaveText(fourth)
      await expect(cards.nth(3).getByTestId('quiz-q-suggested')).toHaveCount(1)       // still a short answer
      await expect(visible(page.getByTestId('quiz-refine-input'))).toHaveValue('')
      // A request the AI finds nothing in is explained, and changes nothing
      await visible(page.getByTestId('quiz-refine-input')).fill('Make it nicer')
      await visible(page.getByTestId('quiz-refine-go')).click()
      await expect(visible(page.getByTestId('quiz-refine-error'))).toContainText('found nothing to change')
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
        .toHaveText('1 approved question will be published; 4 not approved will be left out.')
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

      // Change a setting: a wrong timer is refused in the form, a right one is saved
      await visible(page.getByTestId('quiz-settings-edit')).click()
      await expect(visible(page.getByTestId('quiz-set-mode-quiz'))).toBeDisabled()     // a game times each question
      await visible(page.getByTestId('quiz-set-seconds')).fill('2')
      await visible(page.getByTestId('quiz-settings-save')).click()
      await expect(visible(page.getByTestId('quiz-settings-error'))).toContainText('5 to 600 seconds per question')
      await visible(page.getByTestId('quiz-set-seconds')).fill('30')
      await visible(page.getByTestId('quiz-set-speed-toggle')).click()
      await visible(page.getByTestId('quiz-settings-save')).click()
      await expect(all(page, 'quiz-settings-sheet')).toHaveCount(0)
      await expect(visible(page.getByTestId('quiz-set-timer'))).toHaveText('30 s per question')
      await expect(visible(page.getByTestId('quiz-set-speed'))).toHaveText('Off')

      // Publish: read-only, with close / back to draft
      await expect(visible(page.getByTestId('quiz-publish-hint'))).toHaveText('All 5 questions will be published.')
      await visible(page.getByTestId('quiz-publish')).click()
      await expect(visible(page.getByText('Quiz published. Students were notified.'))).toBeVisible()
      await expect(visible(page.getByTestId('quiz-status'))).toHaveText('Published')
      await expect(visible(page.getByTestId('quiz-published-card'))).toBeVisible()
      await expect(all(page, 'quiz-q-edit')).toHaveCount(0)
      await expect(all(page, 'quiz-refine')).toHaveCount(0)
      await expect(all(page, 'quiz-settings-edit')).toHaveCount(0)
      await noSidewaysScroll(page, 1280)

      // The list shows it as published
      await visible(page.getByLabel('Back')).click()
      const row = visible(all(page, 'quiz-row').filter({ hasText: 'E2e boundary values quiz' }))
      await expect(row).toContainText('Published')
      await expect(row).toContainText('Live game · 5 questions · 5 approved')
      expect(errors).toEqual([])
    })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Quiz bottom tab drafts a graded quiz from only the material; the editor fits the phone', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)
    await draft(page,
      () => visible(page.getByRole('tab', { name: 'Quiz' }).or(page.getByRole('link', { name: 'Quiz' }))).click(),
      'Graded quiz, 2 questions on E2E partitions, only the material, 10 minutes')
    await expect(visible(page.getByText('E2e partitions quiz', { exact: true }))).toBeVisible()
    await expect(visible(page.getByTestId('quiz-set-type'))).toHaveText('Graded')
    await expect(visible(page.getByTestId('quiz-set-timer'))).toHaveText('10 min for the whole quiz')
    await expect(visible(page.getByTestId('quiz-set-release'))).toBeVisible()
    await expect(all(page, 'quiz-q-origin')).toHaveText(['From material', 'From material'])
    await noSidewaysScroll(page, 390)
    for (const card of await all(page, 'quiz-question').all()) {
      const box = await card.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }

    // A draft can be deleted (a second tap confirms); the list no longer has it
    await visible(page.getByTestId('quiz-delete')).click()
    await expect(visible(page.getByTestId('quiz-delete'))).toContainText('Tap again to delete the draft')
    await visible(page.getByTestId('quiz-delete')).click()
    await expect(visible(page.getByTestId('quiz-new'))).toBeVisible()
    await expect(all(page, 'quiz-row').filter({ hasText: 'E2e partitions quiz' })).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
