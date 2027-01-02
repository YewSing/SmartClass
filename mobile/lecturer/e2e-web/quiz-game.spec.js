// Hosting a live game from the browser (FR-610–FR-614). backend/scripts/e2e_game.py
// publishes the game quiz "E2E Live game" (3 multiple-choice questions, 60 s each, speed bonus) in WIA0000
// and hands over access tokens of enrolled students, who join and answer through the real API while the
// lecturer hosts: lobby with the players arriving live, a question with its countdown and live answer
// count, pause/resume, the reveal (correct option, class split, explanation) with the leaderboard, a
// skipped question, and the end with the final leaderboard. Nothing of the answer is on the page before
// the reveal. Teardown removes the quiz with its game and the notifications it sent.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const API = `http://127.0.0.1:${Number(process.env.E2E_WEB_API_PORT || 8001)}`
const script = (...args) =>
  execFileSync('python', ['scripts/e2e_game.py', ...args, '--course', 'WIA0000'], { cwd: BACKEND, stdio: 'pipe' }).toString()

const visible = (locator) => locator.filter({ visible: true }).first()
const all = (page, id) => page.getByTestId(id).filter({ visible: true })

let seeded = null

test.beforeAll(() => {
  const out = script('seed', '--students', '3', '--api', API).trim().split('\n').pop()
  seeded = JSON.parse(out)
})
test.afterAll(() => { script('teardown') })

async function asStudent(student, method, p, body) {
  const res = await fetch(`${API}/student/me/quizzes/${seeded.quiz_id}/game${p}`, {
    method,
    headers: { Authorization: `Bearer ${student.token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${JSON.stringify(data)}`)
  return data
}

// The student answers the running question with the option of that text
async function answer(student, optionText) {
  const s = await asStudent(student, 'GET', '')
  expect(s.reveal).toBeNull()                                // nothing of the answer before the reveal
  const option = s.question.options.find(o => o.text === optionText)
  return asStudent(student, 'PUT', `/answers/${s.question.id}`, { option_index: option.index })
}

async function login(page) {
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()
}

async function openGameQuiz(page, openTab) {
  await openTab()
  await expect(visible(page.getByTestId('quiz-new'))).toBeVisible()
  await visible(page.getByTestId('quiz-course-WIA0000')).click()       // the course's own quiz page
  await visible(page.getByTestId('quiz-type-game')).click()
  // a published game opens straight on its host page
  await visible(all(page, 'quiz-row').filter({ hasText: 'E2E Live game' })).click()
}

async function noSidewaysScroll(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

test.describe.configure({ mode: 'serial' })

test.describe('at 1280 px', () => {
  test('lobby → question with countdown and live answers → pause/resume → reveal and leaderboard → skip → end',
    async ({ page }) => {
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      const players = seeded.students
      expect(players.length).toBeGreaterThanOrEqual(2)
      await login(page)
      await openGameQuiz(page, () => page.getByTestId('sidenav-Quiz').click())

      // Not started yet: start it (students are notified)
      await expect(visible(page.getByTestId('game-start-card'))).toBeVisible()
      await visible(page.getByTestId('game-start')).click()
      await expect(visible(page.getByTestId('game-phase'))).toHaveText('Lobby')
      await expect(visible(page.getByTestId('game-players'))).toHaveText('0 players')
      await expect(visible(page.getByTestId('game-release'))).toHaveText(/Start question 1/)

      // Players join from their phones: the count arrives over the websocket
      for (const p of players) await asStudent(p, 'POST', '/join')
      await expect(visible(page.getByTestId('game-players'))).toHaveText(`${players.length} players`)

      // Question 1: text, options, countdown and answer count; no correct option, split or explanation yet
      await visible(page.getByTestId('game-release')).click()
      await expect(visible(page.getByTestId('game-phase'))).toHaveText('Question running')
      await expect(visible(page.getByTestId('game-progress'))).toHaveText('Question 1 of 3')
      await expect(visible(page.getByTestId('game-question-text'))).toHaveText('E2E game: Which technique tests the edges of a range?')
      await expect(all(page, 'game-option')).toHaveCount(3)
      await expect(all(page, 'game-option-correct')).toHaveCount(0)
      await expect(all(page, 'game-option-count')).toHaveCount(0)
      await expect(all(page, 'game-explanation')).toHaveCount(0)
      // (the quiz editor underneath, hidden, has the explanation: lecturers see answers there)
      await expect(page.getByText('Boundary value analysis picks values at the edges.').filter({ visible: true })).toHaveCount(0)
      await expect(visible(page.getByTestId('game-clock'))).toHaveAttribute('aria-label', /^Time left (0:[0-5]\d|1:00)$/)
      await expect(visible(page.getByTestId('game-answered'))).toHaveText(`0 of ${players.length} answered`)

      // Answers come in live: all but one right
      const [wrong, ...right] = players
      for (const p of right) await answer(p, 'Boundary value analysis')
      await answer(wrong, 'Smoke testing')
      await expect(visible(page.getByTestId('game-answered'))).toHaveText(`${players.length} of ${players.length} answered`)
      await expect(all(page, 'game-option-correct')).toHaveCount(0)

      // Pause stops the countdown; resume goes on
      await visible(page.getByTestId('game-pause')).click()
      await expect(visible(page.getByTestId('game-phase'))).toHaveText('Paused')
      await expect(visible(page.getByTestId('game-paused'))).toBeVisible()
      await expect(visible(page.getByTestId('game-clock'))).toHaveAttribute('aria-label', /^Paused at \d:\d\d$/)
      const pausedAt = await visible(page.getByTestId('game-clock')).getAttribute('aria-label')
      await page.waitForTimeout(2200)
      await expect(visible(page.getByTestId('game-clock'))).toHaveAttribute('aria-label', pausedAt)
      await visible(page.getByTestId('game-resume')).click()
      await expect(visible(page.getByTestId('game-phase'))).toHaveText('Question running')

      // Show the answer now: the correct option, the class split, the explanation, then the leaderboard
      await visible(page.getByTestId('game-reveal')).click()
      await expect(visible(page.getByTestId('game-phase'))).toHaveText('Answer shown')
      await expect(visible(page.getByTestId('game-option-correct'))).toContainText('Boundary value analysis')
      const pct = Math.round(right.length * 100 / players.length)
      await expect(visible(page.getByTestId('game-option-correct'))).toContainText(`${right.length} · ${pct}%`)
      await expect(visible(page.getByTestId('game-reveal-summary'))).toHaveText(`${right.length} right · 1 wrong`)
      await expect(visible(page.getByTestId('game-explanation'))).toContainText('Boundary value analysis picks values at the edges.')
      await expect(visible(page.getByTestId('game-board'))).toContainText('Leaderboard after question 1')
      await expect(all(page, 'game-board-row')).toHaveCount(players.length)
      await expect(all(page, 'game-board-row').first()).toContainText('+')      // a right answer's points
      await expect(all(page, 'game-board-row').last()).not.toContainText('+')   // the wrong one gained nothing

      // Question 2 is skipped: no reveal, counts for nothing
      await expect(visible(page.getByTestId('game-release'))).toHaveText(/Next question \(2 of 3\)/)
      await visible(page.getByTestId('game-release')).click()
      await expect(visible(page.getByTestId('game-progress'))).toHaveText('Question 2 of 3')
      await visible(page.getByTestId('game-skip')).click()
      await expect(visible(page.getByTestId('game-skipped'))).toBeVisible()
      await expect(visible(page.getByTestId('game-board'))).toContainText('Leaderboard after question 2')

      // Question 3: one answer, reveal; after the last question only End is left
      await visible(page.getByTestId('game-release')).click()
      await expect(visible(page.getByTestId('game-progress'))).toHaveText('Question 3 of 3')
      await answer(right[0], 'Unit testing')
      await expect(visible(page.getByTestId('game-answered'))).toHaveText(`1 of ${players.length} answered`)
      await visible(page.getByTestId('game-reveal')).click()
      await expect(visible(page.getByTestId('game-option-correct'))).toContainText('Unit testing')
      await expect(all(page, 'game-release')).toHaveCount(0)
      await expect(visible(page.getByTestId('game-board'))).toContainText('Leaderboard after question 3')

      // End (a second tap confirms): the final leaderboard
      await visible(page.getByTestId('game-end')).click()
      await expect(visible(page.getByTestId('game-end'))).toHaveText(/Tap again to end the game/)
      await visible(page.getByTestId('game-end')).click()
      await expect(visible(page.getByTestId('game-phase'))).toHaveText('Ended')
      await expect(visible(page.getByTestId('game-ended'))).toBeVisible()
      await expect(visible(page.getByTestId('game-board'))).toContainText('Final results')
      await expect(all(page, 'game-board-row')).toHaveCount(players.length)
      await expect(all(page, 'game-controls')).toHaveCount(0)
      await expect(visible(page.getByTestId('game-review'))).toBeVisible()
      await expect(all(page, 'game-review-question')).toHaveCount(3)
      await expect(all(page, 'game-review-counts').first())
        .toHaveText(`${players.length} answered · ${right.length} right · 1 wrong`)
      await expect(all(page, 'game-review-error')).toHaveCount(0)
      await noSidewaysScroll(page, 1280)

      // Students can open their own answers in the finished-game review too
      const final = await asStudent(right[0], 'GET', '')
      expect(final.phase).toBe('ended')
      expect(final.points).toBeGreaterThan(200)
      const studentReview = await asStudent(wrong, 'GET', '/review')
      expect(studentReview.course_id).toBeTruthy()
      expect(studentReview.questions[0].my_correct).toBe(false)

      // The quiz is closed now; the course's list shows it as closed
      await visible(page.getByLabel('Back')).click()
      await expect(visible(all(page, 'quiz-row').filter({ hasText: 'E2E Live game' }).getByTestId('quiz-row-status')))
        .toHaveText('Closed')
      expect(errors).toEqual([])
    })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the played game opens from the Quiz tab with its final leaderboard and fits the phone', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)
    await openGameQuiz(page,
      () => visible(page.getByRole('tab', { name: 'Quiz' }).or(page.getByRole('link', { name: 'Quiz' }))).click())
    await expect(visible(page.getByTestId('game-phase'))).toHaveText('Ended')
    await expect(visible(page.getByTestId('game-board'))).toContainText('Final results')
    await noSidewaysScroll(page, 390)
    for (const row of await all(page, 'game-board-row').all()) {
      const box = await row.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }
    expect(errors).toEqual([])
  })
})
