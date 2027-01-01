// Most-missed quiz topics and questions on "Before next class" (T111, FR-824): counts, the sections to
// revisit and the correct answer, with no student names.
// Seeds the synthetic notes and a quiz three students of WIA0000 took, and removes both afterwards.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const API = `http://127.0.0.1:${process.env.E2E_WEB_API_PORT || 8001}`
const run = (script, ...args) => execFileSync('python', [`scripts/${script}`, ...args, '--course', 'WIA0000'],
  { cwd: BACKEND, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })

const visible = (locator) => locator.filter({ visible: true }).first()
let students

test.beforeAll(() => {
  run('e2e_assistant.py', 'seed')
  students = JSON.parse(run('e2e_quiz_results.py', 'seed', '--all-miss-q2', '--api', API).trim().split('\n').pop()).students
})
test.afterAll(() => {
  run('e2e_quiz_results.py', 'teardown')
  run('e2e_assistant.py', 'teardown')
})

test('the lecturer sees what the class missed most, without names', async ({ page }) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()

  await page.getByTestId('sidenav-Assistant').click()
  await page.getByTestId('assistant-course-picker').click()
  await page.getByText(/^WIA0000 — /).last().click()     // the option, not the closed picker's label
  await page.getByTestId('assistant-before-class').click()

  const card = page.getByTestId('most-missed')
  await expect(card).toBeVisible()
  // All three students got question 2, on "Test design", wrong: the fewest that can show
  const topic = card.getByTestId('most-missed-topic').filter({ hasText: 'Test design' })
  await expect(topic.getByText('3 of 3 students wrong')).toBeVisible()
  await expect(topic.getByTestId('most-missed-section').first()).toContainText(/Testing notes \(E2E\) · page [12]/)
  const question = card.getByTestId('most-missed-question')
    .filter({ hasText: 'E2E results: Which technique splits inputs into classes that behave the same?' })
  await expect(question).toContainText('E2E Results quiz, Q2, 3 of 3 wrong')
  await expect(question).toContainText('Equivalence partitioning')
  for (const s of students) await expect(card).not.toContainText(s.name)

  expect(errors).toEqual([])
})
