// The attendance list has one card per course and filters by course and date range. The list is a stub, so nothing is
// written and the numbers don't depend on what is in the database.
const { test, expect } = require('@playwright/test')

const API_PORT = Number(process.env.E2E_WEB_API_PORT || 8001)
const visible = (locator) => locator.filter({ visible: true }).first()

const session = (id, code, day, extra = {}) => ({
  id, class_id: id, class_code: code, class_name: 'Test Class', status: 'closed',
  opened_at: `${day}T10:00:00`, starts_at: `${day}T10:00:00`, ends_at: `${day}T12:00:00`, closed_at: `${day}T12:00:00`,
  present: 6, absent: 2, ...extra,
})
const SESSIONS = [
  session(4, 'WIA2001', '2026-12-29'),
  session(3, 'WIA0000', '2026-12-23', { status: 'cancelled' }),
  // the server was off when this class ended and closed it ten days later
  session(2, 'WIA0000', '2026-12-21', { status: 'needs_confirmation', closed_at: '2026-12-31T12:38:00' }),
  session(1, 'WIA2001', '2026-12-15'),
]

async function openAttendance(page, open, sessions = SESSIONS) {
  await page.route((url) => url.port === String(API_PORT) && url.pathname === '/lecturer/sessions',
    (route) => route.fulfill({ json: sessions, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()
  await open()
  await expect(visible(page.getByTestId('session-count-WIA0000'))).toHaveText(`${sessions.filter(s => s.class_code === 'WIA0000').length} classes`)
}

test('one card per course, filtered by course and dates in one row', async ({ page }) => {
  await openAttendance(page, () => page.getByTestId('sidenav-Attendance').click())
  const rows = page.getByTestId('session-row').filter({ visible: true })
  const shown = (code) => visible(page.getByTestId(`session-shown-${code}`))
  const from = page.getByTestId('session-from')
  const to = page.getByTestId('session-to')

  // Pills and dates share one line
  const pill = await page.getByTestId('session-course-All').boundingBox()
  const box = await to.boundingBox()
  expect(Math.abs((pill.y + pill.height / 2) - (box.y + box.height / 2))).toBeLessThan(6)

  // The first course is open and the other closed; the course's name is on its card, not on each class
  const second = page.getByTestId('session-card-WIA2001')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).not.toContainText('Test Class')
  await expect(rows.first()).toContainText('Wed, 10:00')
  await second.getByTestId('session-toggle-WIA2001').click()
  await expect(rows).toHaveCount(4)
  await expect(second.getByText('WIA2001', { exact: true })).toHaveCount(1)
  await expect(second.getByText('Test Class', { exact: true })).toBeVisible()

  // A class that wasn't held stays listed, and only a closed class has a rate
  await expect(rows.nth(0)).toContainText('Not held')
  await expect(rows.nth(1)).toContainText('Confirm if held')
  await expect(rows.nth(1)).not.toContainText('%')
  await expect(rows.nth(2).getByTestId('session-rate')).toHaveText('75%')

  // The (i) explains the rate
  await page.getByTestId('session-rate-info').click()
  await expect(page.getByText('Excused students are not counted.')).toBeVisible()
  await page.getByLabel('Close').click({ position: { x: 5, y: 400 } })
  await expect(page.getByText('Excused students are not counted.')).toHaveCount(0)

  await page.getByTestId('session-course-WIA2001').click()
  await expect(page.getByTestId('session-card-WIA0000')).toHaveCount(0)
  await expect(rows).toHaveCount(2)
  await from.fill('2026-12-20')
  await expect(shown('WIA2001')).toHaveText('1 of 2 classes are on these dates')
  await expect(rows).toHaveCount(1)
  await page.getByTestId('session-course-WIA0000').click()
  await to.fill('2026-12-21')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Confirm if held')
  // With dates picked every course is open, also one closed by hand before
  await page.getByTestId('session-course-All').click()
  await expect(shown('WIA2001')).toHaveText('No classes between these dates')

  await to.fill('2026-12-01')
  await expect(page.getByTestId('session-dates-error')).toHaveText('The first date must not be after the second.')
  await from.fill('2026-11-30')
  await expect(page.getByTestId('session-dates-error')).toHaveCount(0)
  await expect(shown('WIA0000')).toHaveText('No classes between these dates')

  await page.getByTestId('session-dates-clear').click()
  await expect(page.getByTestId('session-shown-WIA0000')).toHaveCount(0)
  await expect(rows).toHaveCount(2)
})

test('a course shows its latest five classes, then all; a course with a class running starts open', async ({ page }) => {
  const many = Array.from({ length: 7 }, (_, i) => session(20 - i, 'WIA0000', `2026-12-${20 - i}`))
  await openAttendance(page, () => page.getByTestId('sidenav-Attendance').click(),
    [session(30, 'WIA2001', '2026-12-29', { status: 'open', closed_at: null }), ...many])
  const first = page.getByTestId('session-card-WIA0000').getByTestId('session-row')
  await expect(first).toHaveCount(5)
  await page.getByTestId('session-show-all-WIA0000').click()
  await expect(first).toHaveCount(7)
  await expect(page.getByTestId('session-show-all-WIA0000')).toHaveCount(0)
  const live = page.getByTestId('session-card-WIA2001').getByTestId('session-row')
  await expect(live).toContainText('Open now')
  await expect(live).not.toContainText('%')
})

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the dates move under the pills and stay on the screen', async ({ page }) => {
    await openAttendance(page, () =>
      visible(page.getByRole('tab', { name: 'Attendance' }).or(page.getByRole('link', { name: 'Attendance' }))).click())
    await page.getByTestId('session-from').fill('2026-12-20')
    const pill = await page.getByTestId('session-course-All').boundingBox()
    const clear = await page.getByTestId('session-dates-clear').boundingBox()
    expect(clear.y).toBeGreaterThan(pill.y + pill.height)
    expect(clear.x + clear.width).toBeLessThanOrEqual(390)
  })
})
