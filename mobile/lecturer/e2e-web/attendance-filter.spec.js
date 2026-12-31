// The attendance list filters by course and by date range, in one row. The list is a stub, so nothing is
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

async function openAttendance(page, open) {
  await page.route((url) => url.port === String(API_PORT) && url.pathname === '/lecturer/sessions',
    (route) => route.fulfill({ json: SESSIONS, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.goto('/')
  await page.getByText('Administrator sign-in', { exact: true }).click()
  await page.getByPlaceholder('your@um.edu.my').fill('devlecturer@um.edu.my')
  await page.getByPlaceholder('Enter password').fill('DevTest@1234')
  await page.getByText('Sign In', { exact: true }).click()
  await expect(visible(page.getByTestId('home-class-card'))).toBeVisible()
  await open()
  await expect(visible(page.getByTestId('session-count'))).toHaveText('4 sessions')
}

test('the list filters by course and dates in one row', async ({ page }) => {
  await openAttendance(page, () => page.getByTestId('sidenav-Attendance').click())
  const rows = page.getByTestId('session-row').filter({ visible: true })
  const count = visible(page.getByTestId('session-count'))
  const from = page.getByTestId('session-from')
  const to = page.getByTestId('session-to')

  // Pills and dates share one line
  const pill = await page.getByTestId('session-course-All').boundingBox()
  const box = await to.boundingBox()
  expect(Math.abs((pill.y + pill.height / 2) - (box.y + box.height / 2))).toBeLessThan(6)

  // The code is a label above the name, shown once
  await expect(rows.first().getByText('WIA2001', { exact: true })).toHaveCount(1)
  await expect(rows.first().getByText('Test Class', { exact: true })).toBeVisible()

  // A class that wasn't held stays listed, and a late close doesn't stretch the class
  await expect(rows.nth(1)).toContainText('Not held')
  await expect(rows.nth(2)).toContainText('(120 min)')

  await page.getByTestId('session-course-WIA2001').click()
  await expect(count).toHaveText('2 of 4 sessions')
  await from.fill('2026-12-20')
  await expect(count).toHaveText('1 of 4 sessions')
  await expect(rows).toHaveCount(1)
  await page.getByTestId('session-course-WIA0000').click()
  await to.fill('2026-12-21')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Confirm if held')

  await to.fill('2026-12-01')
  await expect(page.getByTestId('session-dates-error')).toHaveText('The first date must not be after the second.')
  await from.fill('2026-11-30')
  await expect(page.getByTestId('session-dates-error')).toHaveCount(0)
  await expect(page.getByText('No sessions match these filters.')).toBeVisible()

  await page.getByTestId('session-dates-clear').click()
  await page.getByTestId('session-course-All').click()
  await expect(count).toHaveText('4 sessions')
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
