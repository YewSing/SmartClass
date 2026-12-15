import { test } from 'node:test'
import assert from 'node:assert/strict'
import { restoreSession } from './session.js'

const failWith = (status) => async () => { throw Object.assign(new Error('x'), { status }) }

test('no stored token: show Login without calling the server', async () => {
  let called = false
  const r = await restoreSession({ hasStoredSession: false, fetchMe: async () => { called = true } })
  assert.deepEqual(r, { user: null, signOut: false })
  assert.equal(called, false)
})

test("a student's stored token signs straight in", async () => {
  const me = { name: 'Ali', roleKey: 'student' }
  assert.equal((await restoreSession({ hasStoredSession: true, fetchMe: async () => me })).user, me)
})

test("a lecturer's or admin's stored token is not used and is cleared", async () => {
  for (const roleKey of ['lecturer', 'admin']) {
    const r = await restoreSession({ hasStoredSession: true, fetchMe: async () => ({ roleKey }) })
    assert.deepEqual(r, { user: null, signOut: true })
  }
})

test('a rejected session is cleared; a network failure keeps the tokens', async () => {
  for (const status of [401, 403]) {
    assert.deepEqual(await restoreSession({ hasStoredSession: true, fetchMe: failWith(status) }), { user: null, signOut: true })
  }
  assert.deepEqual(await restoreSession({ hasStoredSession: true, fetchMe: failWith(undefined) }), { user: null, signOut: false })
})
