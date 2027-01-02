// Lecturer dashboard in the browser (FR-202, FR-208). Real data: unread urgent and
// important notifications sit at the top until opened (a new one arrives live), in one card that shows
// the newest three and "See all" for the rest. Today's classes are
// not listed again under the session card. Stubbed API answers: the loading,
// error/retry state, no attendance or interaction card without a live class, and the session card's
// End class / +15 min controls. At 1280 px and at phone width.
// Seeds devlecturer's notifications with backend/scripts/e2e_notifications.py and restores them after.
const path = require('path')
const { execFileSync } = require('child_process')
const { test, expect } = require('@playwright/test')

const BACKEND = path.join(__dirname, '..', '..', '..', 'backend')
const USER = 'devlecturer@um.edu.my'
const API_PORT = Number(process.env.E2E_WEB_API_PORT || 8001)
const API = `http://localhost:${API_PORT}`
const notifData = (...args) =>
  execFileSync('python', ['scripts/e2e_notifications.py', ...args, '--user', USER], { cwd: BACKEND, stdio: 'pipe' })

const visible = (locator) => locator.filter({ visible: true }).first()
const apiPath = (p) => (url) => url.port === String(API_PORT) && url.pathname === p
const priority = (page) => page.getByTestId('dash-priority').filter({ visible: true })

async function login(page) {
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill(USER)
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()
}

const dashboardBody = (extra = {}) => ({
  date: '2026-11-22',
  today_classes: [],
  attendance_overview: null,
  priority_notifications: [],
  unread_count: 0,
  participation: null,
  quizzes: { running: [], recent: [] },
  at_risk_alerts: { students: 0, courses: [], newest: [] },
  ...extra,
})

test.afterEach(() => { notifData('clean') })

test('Start now confirms the next upcoming class and stays enabled without a current slot', async ({ page }) => {
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][(new Date().getDay() + 1) % 7]
  const cls = { id: 77004, course_id: 700, course_code: 'WIF3004', course_name: 'WIF3004 Algorithms',
    type: 'TUTORIAL', label: 'Group A', day_of_week: day, start_time: '23:50', end_time: '23:59', room: 'DK1',
    lecturer_id: 1, lecturer_name: 'E2E Lecturer', enrolled_count: 2 }
  let posted
  await page.route(apiPath('/classes'), route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([cls]) }))
  await page.route(apiPath('/lecturer/sessions'), route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route(apiPath('/lecturer/sessions'), route => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON()
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
      id: 88004, occurrence_id: cls.id, class_id: cls.id, class_code: cls.course_code, class_name: 'Algorithms — Group A',
      lecturer_id: 1, status: 'open', class_date: '2026-11-23', starts_at: '2026-11-23T23:50:00',
      ends_at: '2026-11-24T00:00:00', opened_at: '2026-11-23T23:50:00', source: 'manual',
    }) })
  })
  await login(page)
  const start = visible(page.getByTestId('home-start-now'))
  await expect(start).toBeEnabled()
  await start.click()
  await expect(visible(page.getByText('Start this class?'))).toBeVisible()
  await expect(visible(page.getByTestId('home-class-card'))).toContainText('WIF3004')
  await expect(visible(page.getByText('Group A'))).toBeVisible()
  await expect(visible(page.getByText(new RegExp(`${day} · 23:50–23:59 · DK1`)))).toBeVisible()
  await visible(page.getByText('Start', { exact: true })).click()
  await expect.poll(() => posted).toEqual({ occurrence_id: cls.id, end_other_session: false })
})

test.describe('at 1280 px', () => {
  test('priority notifications stay on top until read; live arrival', async ({ page }) => {
    notifData('seed')
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page)

    // Newest first (the face enrolment was seeded after the urgent notice); general ones are only in the feed
    await expect(priority(page)).toHaveCount(2)
    await expect(priority(page).nth(0)).toContainText('E2E face enrolment to review')
    await expect(priority(page).nth(1)).toContainText('E2E urgent notice')
    await expect(priority(page).nth(1)).toContainText('Urgent')
    await expect(priority(page).filter({ hasText: 'E2E general update' })).toHaveCount(0)

    // They sit above everything else on the page
    const top = await visible(page.getByTestId('dash-priority-list')).boundingBox()
    const header = await visible(page.getByTestId('home-class-card')).boundingBox()
    expect(top.y).toBeLessThan(header.y)

    // The session card is the only list of today's classes (no separate "Today" section)
    await expect(page.getByTestId('dash-today-class')).toHaveCount(0)

    // Opening one marks it read: it leaves the top, the bell goes down
    await priority(page).filter({ hasText: 'E2E urgent notice' }).click()
    await expect(priority(page)).toHaveCount(1)
    await expect(visible(page.getByTestId('notif-bell-count'))).toHaveText('2')

    // A new important one arrives live, without a reload
    notifData('send', '--api', API)
    await expect(priority(page).filter({ hasText: 'Test notification' })).toHaveCount(1)
    await expect(priority(page)).toHaveCount(2)

    // One with a link opens its screen; back on the dashboard it's gone from the top
    await priority(page).filter({ hasText: 'E2E face enrolment to review' }).click()
    await expect(visible(page.getByText('Face verification', { exact: true }))).toBeVisible()
    await visible(page.getByLabel('Back')).click()
    await expect(priority(page)).toHaveCount(1)
    await expect(priority(page).first()).toContainText('Test notification')
    expect(errors).toEqual([])
  })

  test('many priority notifications stay in one card with See all', async ({ page }) => {
    const items = [1, 2, 3, 4, 5].map(id => ({
      id, event: 'announcement.posted', priority: id === 1 ? 'urgent' : 'important', title: `E2E attention ${id}`,
      message: `Message ${id}`, link: null, read: false, read_at: null, created_at: new Date(Date.now() - 3600000).toISOString(),
    }))
    await page.route(apiPath('/lecturer/dashboard'), (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(dashboardBody({ priority_notifications: items, unread_count: 5 })),
    }))
    await login(page)
    await expect(priority(page)).toHaveCount(3)
    await expect(priority(page).nth(0)).toContainText('E2E attention 1')
    await expect(priority(page).filter({ hasText: 'E2E attention 4' })).toHaveCount(0)
    await expect(visible(page.getByTestId('dash-priority-count'))).toHaveText('5 important')
    const all = visible(page.getByTestId('dash-priority-all'))
    await expect(all).toHaveText(/See all \(2 more\)/)
    await all.click()
    await expect(visible(page.getByTestId('notif-prefs'))).toBeVisible()
    await expect(page.getByTestId('dash-priority-all').filter({ visible: true })).toHaveCount(0)
  })

  test('Post announcement from My classes: picks a course, checks the form, then posts to SPeCTRUM', async ({ page }) => {
    const sent = []
    await page.route((url) => url.port === String(API_PORT) && /\/lecturer\/courses\/\d+\/announcements$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        sent.push(route.request().postDataJSON())
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
          id: 1, occurrence_id: 1, title: 'Room change', message: 'DK2 today', recipient_count: 8,
          moodle_status: 'pending', created_at: new Date().toISOString(),
        }) })
      })
    await login(page)
    await visible(page.getByTestId('home-announce')).click()
    await expect(visible(page.getByTestId('announce-sheet'))).toBeVisible()
    await visible(page.getByTestId('announce-post')).click()
    await expect(visible(page.getByTestId('announce-error'))).toHaveText('Write a title.')
    await visible(page.getByTestId('announce-title')).fill('Room change')
    await visible(page.getByTestId('announce-message')).fill('DK2 today')
    await visible(page.getByTestId('announce-post')).click()
    await expect(page.getByText('Announcement sent to 8 students and being posted to SPeCTRUM')).toBeVisible()
    expect(sent).toEqual([{ title: 'Room change', message: 'DK2 today', post_to_moodle: true }])
    await expect(page.getByTestId('announce-sheet').filter({ visible: true })).toHaveCount(0)
  })

  test('running and recent quizzes and students at risk', async ({ page }) => {
    await page.route(apiPath('/lecturer/dashboard'), (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(dashboardBody({
        quizzes: {
          running: [{ quiz_id: 901, title: 'E2E live game', course_code: 'WIA0000', type: 'game', state: 'live',
            closes_at: null, submitted: 0, expected: 8 },
          { quiz_id: 902, title: 'E2E open quiz', course_code: 'WIA0000', type: 'graded', state: 'open',
            closes_at: null, submitted: 3, expected: 8 }],
          recent: [{ quiz_id: 903, title: 'E2E closed quiz', course_code: 'WIA0000', closed_at: '2026-12-10T10:00:00',
            takers: 7, average: 62.5 }],
        },
        at_risk_alerts: { students: 2, courses: [{ course_id: 4, course_code: 'WIA0000', students: 2 }],
          newest: [{ alert_id: 1, course_id: 4, course_code: 'WIA0000', student_name: 'E2E Aina', rule: 'attendance_rate',
            rule_label: 'Low attendance', raised_at: '2026-12-10T10:00:00' }] },
      })),
    }))
    await login(page)
    const running = page.getByTestId('dash-quiz-running').filter({ visible: true })
    await expect(running).toHaveCount(2)
    await expect(running.nth(0)).toContainText('E2E live game')
    await expect(running.nth(0)).toContainText('Live')
    await expect(running.nth(1)).toContainText('3 of 8 submitted')
    await expect(visible(page.getByTestId('dash-quiz-recent'))).toContainText('62.5%')
    await expect(visible(page.getByTestId('dash-risk'))).toContainText('2 students')
    await expect(visible(page.getByTestId('dash-risk-course'))).toContainText('Newest: E2E Aina · Low attendance')
    await visible(page.getByTestId('dash-risk-course')).click()
    await expect(visible(page.getByTestId('analytics-class'))).toBeVisible()
  })

  test('loading, then an error with retry', async ({ page }) => {
    let fail = true
    await page.route(apiPath('/lecturer/sessions'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.route(apiPath('/lecturer/dashboard'), async (route) => {
      if (!fail) return route.fallback()
      await new Promise((r) => setTimeout(r, 1500))
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'Server error' }) })
    })
    await page.goto('/')
    await page.getByText('Administrator sign-in', { exact: true }).click()
    await page.getByPlaceholder('your@um.edu.my').fill(USER)
    await page.getByPlaceholder('Enter password').fill('DevTest@1234')
    await page.getByText('Sign In', { exact: true }).click()

    await expect(visible(page.getByTestId('dash-loading'))).toBeVisible()
    await expect(visible(page.getByTestId('dash-error'))).toContainText("Couldn't load the dashboard")
    // The M3 parts of the page still work
    await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()

    fail = false
    await visible(page.getByTestId('dash-retry')).click()
    await expect(visible(page.getByTestId('dash-quizzes'))).toBeVisible()
    await expect(page.getByTestId('dash-error').filter({ visible: true })).toHaveCount(0)
  })

  test('with no live class, Home shows no attendance or interaction card', async ({ page }) => {
    await page.route(apiPath('/lecturer/sessions'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    // A class that ended earlier is still in the dashboard answer
    await page.route(apiPath('/lecturer/dashboard'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(dashboardBody({
        attendance_overview: {
          session_id: 77, occurrence_id: 9001, course_id: 1, course_code: 'WIX1002',
          course_name: 'Fundamentals of Programming', class_type: 'TUTORIAL', class_label: 'T3',
          session_status: 'closed', date: '2026-11-22', starts_at: '2026-11-22T09:00:00',
          enrolled: 20, present: 16, late: 2, excused: 1, absent: 1, not_recorded: 0, rate: 94.7,
        },
      })) }))
    await login(page)

    await expect(visible(page.getByTestId('dash-quizzes-empty'))).toBeVisible()      // the dashboard data is in
    for (const id of ['home-attendance', 'home-interaction', 'dash-overview', 'dash-overview-summary']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }
    await expect(page.getByText(/^(Latest class|Interaction summary)$/)).toHaveCount(0)
    await expect(page.getByText('WIX1002')).toHaveCount(0)
    await expect(page.getByTestId('dash-today-class')).toHaveCount(0)
    await expect(page.getByTestId('dash-priority-list').filter({ visible: true })).toHaveCount(0)
  })

  test('with two classes open, the card names the class its buttons act on', async ({ page }) => {
    const cls = (id, code) => ({
      id, course_id: id, course_code: code, course_name: `${code} name`, type: 'LECTURE', day_of_week: 'Mon', start_time: '09:00',
      end_time: '11:00', room: `Room ${id}`, enrolled: 5,
    })
    const open = (id, classId, code) => ({
      id, class_id: classId, class_code: code, class_name: `${code} name`, status: 'open',
      opened_at: '2026-11-23T09:30:00', starts_at: '2026-11-23T09:30:00', ends_at: '2026-11-23T11:30:00',
      present: 0, late: 0, excused: 0, absent: 0, not_recorded: 5,
    })
    const extended = []
    await page.route(apiPath('/classes'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([cls(1, 'E2E001'), cls(2, 'E2E002')]) }))
    await page.route(apiPath('/lecturer/sessions'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([open(92, 2, 'E2E002'), open(91, 1, 'E2E001')]) }))
    await page.route((url) => url.port === String(API_PORT) && /^\/lecturer\/sessions\/\d+\/extend$/.test(url.pathname), (route) => {
      extended.push(new URL(route.request().url()).pathname)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(open(92, 2, 'E2E002')) })
    })
    await login(page)

    await expect(visible(page.getByTestId('home-class-card'))).toContainText('E2E002')
    await expect(visible(page.getByTestId('home-class-card'))).toContainText('Mon · 09:30–11:30 · Room 2')
    await visible(page.getByTestId('home-session-extend')).click()
    await expect.poll(() => extended).toEqual(['/lecturer/sessions/92/extend'])
  })

  test('the session card extends and ends the live class', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const session = {
      id: 9101, class_id: 1, class_code: 'WIA0000', class_name: 'E2E live class', status: 'open',
      opened_at: '2026-11-22T09:00:00+08:00', starts_at: '2026-11-22T09:00:00+08:00',
      ends_at: '2026-11-22T11:00:00+08:00', present: 3, late: 1, excused: 0, absent: 0, not_recorded: 6,
    }
    const calls = []
    await page.route(apiPath('/lecturer/sessions'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([session]) }))
    await page.route(apiPath(`/lecturer/sessions/${session.id}/extend`), (route) => {
      calls.push(['extend', route.request().postDataJSON()])
      session.ends_at = '2026-11-22T11:15:00+08:00'
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) })
    })
    await page.route(apiPath(`/lecturer/sessions/${session.id}/close`), (route) => {
      calls.push(['close', route.request().method()])
      Object.assign(session, { status: 'closed', closed_at: '2026-11-22T10:30:00+08:00' })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) })
    })
    await login(page)

    // The open class is controlled from the session card: no Live session / Start now button there
    await expect(page.getByTestId('home-live-session')).toHaveCount(0)
    await expect(page.getByTestId('home-start-now').filter({ visible: true })).toHaveCount(0)
    await expect(visible(page.getByTestId('home-session-extend'))).toHaveText(/\+15 min/)
    await expect(visible(page.getByTestId('home-session-end'))).toHaveText(/End class/)
    const card = await visible(page.getByTestId('home-class-card')).boundingBox()
    const ctrl = await visible(page.getByTestId('home-session-extend')).boundingBox()
    expect(ctrl.y).toBeGreaterThan(card.y)
    expect(ctrl.y - card.y).toBeLessThan(160)   // inside the card, not a section further down
    await visible(page.getByTestId('home-session-extend')).click()
    await expect(visible(page.getByText('Extended by 15 min'))).toBeVisible()
    expect(calls).toEqual([['extend', { minutes: 15 }]])

    // End asks first; Keep running backs out without a call
    await visible(page.getByTestId('home-session-end')).click()
    await expect(visible(page.getByText(/End the class now\?/))).toBeVisible()
    await visible(page.getByTestId('home-session-keep')).click()
    await expect(visible(page.getByTestId('home-session-end'))).toBeVisible()
    expect(calls).toHaveLength(1)

    await visible(page.getByTestId('home-session-end')).click()
    await visible(page.getByTestId('home-session-end-confirm')).click()
    await expect(visible(page.getByTestId('home-start-now'))).toBeVisible()   // back to the closed card
    await expect(page.getByTestId('home-session-end').filter({ visible: true })).toHaveCount(0)
    expect(calls[1]).toEqual(['close', 'PUT'])
    expect(errors).toEqual([])
  })
})

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('priority notifications and the session card fit the phone layout', async ({ page }) => {
    notifData('seed')
    await login(page)
    await expect(priority(page)).toHaveCount(2)
    for (const loc of [priority(page).first(), visible(page.getByTestId('home-class-card'))]) {
      const box = await loc.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }
    await priority(page).filter({ hasText: 'E2E urgent notice' }).click()
    await expect(priority(page)).toHaveCount(1)
  })
})
