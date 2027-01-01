// AI Assistant in the browser (T102, FR-815/FR-816): a lecturer asks their own materials, opens a
// citation (the file itself, in a new tab), finds the chat again after leaving, opens the collapsed
// Materials list, then reads the seeded "before next class" summary.
// Seeds a material + question history for devlecturer's WIA0000 and removes them again afterwards.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const seed = (action) =>
  execFileSync('python', ['scripts/e2e_assistant.py', action, '--course', 'WIA0000'], { cwd: BACKEND, stdio: 'pipe' })

const visible = (locator) => locator.filter({ visible: true }).first()

async function login(page) {
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()
}

test.beforeAll(() => { seed('seed') })
test.afterAll(() => { seed('teardown') })

test('a lecturer asks their materials, opens a citation, keeps the chat, and reads the before-class summary', async ({ page }) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await login(page)
  await page.getByTestId('sidenav-Assistant').click()
  await expect(page.getByTestId('assistant-course-picker')).toBeVisible()

  // The tab opens on a new chat, with "Before next class" at hand until the first question
  await expect(visible(page.getByTestId('lecturer-app-hint'))).toBeVisible()
  await expect(visible(page.getByTestId('assistant-before-class'))).toBeVisible()

  // Ask the materials (FR-815): the fake LLM cites passage [1]
  await expect(page.getByTestId('lecturer-ask-input')).toBeVisible()
  await page.getByTestId('lecturer-ask-input').fill('What is boundary value analysis?')
  await page.getByTestId('lecturer-ask-send').click()
  await expect(visible(page.getByText(/This is a test answer from your course materials \[1\]\./))).toBeVisible()
  await expect(page.getByTestId('assistant-before-class')).toHaveCount(0)

  // The citation opens the file itself in a new tab (no in-between screen). The file comes from
  // Moodle, which the E2E backend doesn't reach, so the download is answered here with a tiny PDF.
  // (the app and the API are on different ports, so the stand-in answers CORS like the backend does)
  await page.route('**/lecturer/assistant/materials/*/file', (route) => {
    const cors = {
      'Access-Control-Allow-Origin': route.request().headers().origin ?? '*',
      'Access-Control-Allow-Headers': 'authorization, content-type',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF\n' })
  })
  // (headless Chromium has no PDF viewer, so the check is: a tab opened and the file was fetched)
  const popup = page.waitForEvent('popup')
  const fileFetch = page.waitForResponse((r) => /\/lecturer\/assistant\/materials\/\d+\/file$/.test(r.url())
    && r.request().method() === 'GET')
  await visible(page.getByTestId('lecturer-citation')).click()
  const [tab, fileResponse] = await Promise.all([popup, fileFetch])
  expect(fileResponse.status()).toBe(200)
  await tab.close()
  await expect(page.getByText('Cited passage', { exact: true })).toHaveCount(0)

  // App help and attendance answers (FR-825, FR-827) come in the same chat, each with its label
  await page.getByTestId('lecturer-ask-input').fill('How do I extend a class?')
  await page.getByTestId('lecturer-ask-send').click()
  await expect(visible(page.getByText('App help', { exact: true }))).toBeVisible()
  await expect(visible(page.getByText(/While the class is running, open/))).toBeVisible()
  await page.getByTestId('lecturer-ask-input').fill('Who has low attendance?')
  await page.getByTestId('lecturer-ask-send').click()
  await expect(visible(page.getByText('From your SmartClass data', { exact: true }))).toBeVisible()

  // Leaving and coming back continues the same chat
  await page.getByTestId('assistant-insights').click()
  await expect(visible(page.getByText('What students ask', { exact: true }))).toBeVisible()
  await visible(page.getByLabel('Back')).click()
  await expect(visible(page.getByText('What is boundary value analysis?', { exact: true }))).toBeVisible()
  await expect(visible(page.getByText(/This is a test answer from your course materials \[1\]\./))).toBeVisible()
  // and "New chat" starts an empty one
  await page.getByTestId('assistant-history').click()
  await visible(page.getByTestId('lecturer-new-chat')).click()
  await expect(page.getByText('What is boundary value analysis?', { exact: true })).toHaveCount(0)
  await expect(visible(page.getByTestId('lecturer-app-hint'))).toBeVisible()

  // A suggestion asks its question straight away
  await page.getByTestId('suggest-low-attendance').click()
  await expect(visible(page.getByText('From your SmartClass data', { exact: true }))).toBeVisible()

  // Pressing the tab gives a new chat, from the chat itself and from another page or tab; the old one is kept
  await page.getByTestId('sidenav-Assistant').click()
  await expect(page.getByText('From your SmartClass data', { exact: true })).toHaveCount(0)
  await expect(visible(page.getByTestId('lecturer-app-hint'))).toBeVisible()
  await page.getByTestId('assistant-history').click()
  await page.getByTestId('history-row').first().click()
  await expect(visible(page.getByText('From your SmartClass data', { exact: true }))).toBeVisible()
  await page.getByTestId('sidenav-Home').click()
  await page.getByTestId('sidenav-Assistant').click()
  await expect(visible(page.getByTestId('lecturer-app-hint'))).toBeVisible()
  await expect(page.getByText('From your SmartClass data', { exact: true })).toHaveCount(0)

  // The chat history opens the old chat again, renames it and deletes it
  const row = (name) => page.getByTestId('history-row').filter({ hasText: name }).first()
  await page.getByTestId('assistant-history').click()
  await row('What is boundary value analysis?').click()
  await expect(visible(page.getByText(/This is a test answer from your course materials \[1\]\./))).toBeVisible()
  await page.getByTestId('assistant-history').click()
  await page.getByTestId('history-options').nth(1).click()     // newest first: the second is the one just opened
  await page.getByTestId('chat-rename').click()
  await page.getByTestId('rename-input').fill('BVA check')
  await page.getByTestId('rename-save').click()
  await expect(row('BVA check')).toBeVisible()
  await page.getByTestId('history-options').nth(1).click()
  await page.getByTestId('chat-delete').click()
  await page.getByTestId('chat-delete-confirm').click()
  // Deleting the open chat leaves a new, empty one; the other chat is still in the history
  await expect(visible(page.getByTestId('assistant-before-class'))).toBeVisible()
  await page.getByTestId('assistant-history').click()
  await expect(row('Who has low attendance?')).toBeVisible()
  await expect(page.getByTestId('history-row').filter({ hasText: 'BVA check' })).toHaveCount(0)
  await visible(page.getByLabel('Close chats')).click()

  // Insights: what students ask, Before next class and the materials
  await page.getByTestId('assistant-insights').click()
  await expect(visible(page.getByTestId('insights-before-class'))).toBeVisible()

  // The Materials list starts collapsed and opens on tap
  await expect(page.getByTestId('assistant-materials')).toHaveCount(0)
  await page.getByTestId('assistant-materials-toggle').click()
  await expect(visible(page.getByTestId('assistant-materials'))).toBeVisible()

  // Read the before-next-class summary (FR-816)
  await visible(page.getByLabel('Back')).click()
  await visible(page.getByTestId('assistant-before-class')).click()
  await expect(visible(page.getByText('Revisit', { exact: true }))).toBeVisible()
  await expect(page.getByText('Boundary value analysis is covered in the notes [1].')).toBeVisible()
  await expect(page.getByText('Not covered by the materials', { exact: true })).toBeVisible()

  expect(errors).toEqual([])
})

test('an answer never gets lost or lands in another course', async ({ page }) => {
  // devlecturer teaches one course, so a second one is added to the list the app receives
  await page.route('**/lecturer/assistant/courses', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    await route.fulfill({ response, json: [...json, { ...json[0], course_id: 999999, code: 'WIX9999', name: 'Second course' }] })
  })
  await login(page)
  await page.getByTestId('sidenav-Assistant').click()
  const picker = page.getByTestId('assistant-course-picker')
  await expect(picker).toBeVisible()

  // Hold the answer back, leave for a new chat, and return to the chat that is still waiting
  let release
  const held = new Promise((resolve) => { release = resolve })
  await page.route('**/lecturer/assistant/sessions/*/messages', async (route) => {
    if (route.request().method() === 'POST') await held
    await route.continue()
  })
  await page.getByTestId('lecturer-ask-input').fill('What is a held question?')
  await page.getByTestId('lecturer-ask-send').click()
  await expect(visible(page.getByTestId('lecturer-thinking'))).toBeVisible()
  await page.getByTestId('assistant-history').click()
  await page.getByTestId('lecturer-new-chat').click()
  await expect(page.getByTestId('lecturer-thinking')).toHaveCount(0)
  await page.getByTestId('assistant-history').click()
  await page.getByTestId('history-row').filter({ hasText: 'What is a held question?' }).first().click()
  await expect(visible(page.getByText('What is a held question?', { exact: true }))).toBeVisible()
  await expect(visible(page.getByTestId('lecturer-thinking'))).toBeVisible()
  release()
  await expect(visible(page.getByText(/This is a test answer/))).toBeVisible()
  await page.unroute('**/lecturer/assistant/sessions/*/messages')

  // A question that fails after the tab was pressed for a new chat comes back to the input
  let fail
  const failing = new Promise((resolve) => { fail = resolve })
  await page.route('**/lecturer/assistant/sessions/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await failing
    return route.abort()
  })
  await page.getByTestId('sidenav-Assistant').click()
  await page.getByTestId('lecturer-ask-input').fill('What is a lost question?')
  await page.getByTestId('lecturer-ask-send').click()
  await expect(visible(page.getByTestId('lecturer-thinking'))).toBeVisible()
  await page.getByTestId('sidenav-Assistant').click()
  await expect(page.getByTestId('lecturer-ask-input')).toHaveValue('')
  fail()
  await expect(page.getByTestId('lecturer-ask-input')).toHaveValue('What is a lost question?')
  await page.unroute('**/lecturer/assistant/sessions/*/messages')

  // A failed first question leaves an empty chat behind; after a course change it must not be used
  await page.getByTestId('assistant-history').click()
  await page.getByTestId('lecturer-new-chat').click()
  await page.route('**/lecturer/assistant/sessions/*/messages', (route) => (route.request().method() === 'POST'
    ? route.abort() : route.continue()))
  await page.getByTestId('lecturer-ask-input').fill('Which course is this?')
  await page.getByTestId('lecturer-ask-send').click()
  await expect(page.getByTestId('lecturer-ask-input')).toHaveValue('Which course is this?')
  await page.unroute('**/lecturer/assistant/sessions/*/messages')
  await picker.click()
  await page.getByText('WIX9999 — Second course', { exact: true }).click()
  const created = page.waitForRequest((r) => r.method() === 'POST' && /\/lecturer\/assistant\/sessions$/.test(r.url()))
  await page.getByTestId('lecturer-ask-send').click()
  expect((await created).postDataJSON().course_id).toBe(999999)     // a chat of its own for the other course
})
