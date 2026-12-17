import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkFromUrl, createLinkInbox, createPushTaps } from './appLinks.js'

test('the link in an address that opens the app or the browser', () => {
  assert.equal(linkFromUrl('smartclass-student://quizzes/7', 'smartclass-student'), '/quizzes/7')
  assert.equal(linkFromUrl('smartclass-student:///quizzes/7/result', 'smartclass-student'), '/quizzes/7/result')
  assert.equal(linkFromUrl('http://localhost:8081/?link=/analytics/courses/3', 'smartclass-lecturer'), '/analytics/courses/3')
  assert.equal(linkFromUrl('http://localhost:8081/?a=1&link=%2Fhome#x', 'smartclass-lecturer'), '/home')
  for (const url of ['smartclass-lecturer://quizzes/7', 'smartclass-student://', 'exp://192.168.1.5:8081',
    'smartclass-student://expo-development-client/?url=http%3A%2F%2F192.168.1.5%3A8081', 'http://localhost:8081/', null]) {
    assert.equal(linkFromUrl(url, 'smartclass-student'), null, String(url))
  }
})

test('a link that started the app waits for the sign-in and the screens, and opens once', async () => {
  const opened = []
  let screens
  const inbox = createLinkInbox({
    open: async (l) => { opened.push(l) },
    ready: () => new Promise(r => { screens = r }),
  })
  await inbox.receive('/quizzes/7')
  assert.deepEqual(opened, [])                       // not signed in yet
  const done = inbox.setSignedIn(true)
  assert.deepEqual(opened, [])                       // the screens aren't there yet
  screens(true)
  await done
  assert.deepEqual(opened, ['/quizzes/7'])
  await inbox.setSignedIn(false)
  await inbox.setSignedIn(true)
  assert.deepEqual(opened, ['/quizzes/7'])
})

test('a link opens at once in a running app; the newest one wins while waiting', async () => {
  const opened = []
  const inbox = createLinkInbox({ open: async (l) => { opened.push(l) }, ready: async () => true })
  await inbox.receive('/home')
  await inbox.receive('/quizzes/8')
  await inbox.setSignedIn(true)
  await inbox.receive('/interaction/5')
  assert.deepEqual(opened, ['/quizzes/8', '/interaction/5'])
})

test('a push tap is handled once; without a link it opens the feed', () => {
  const links = []
  const tap = createPushTaps(l => links.push(l))
  const push = (identifier, link) => ({ notification: { request: { identifier, content: { data: { link } } } } })
  assert.equal(tap(push('a', '/quizzes/7')), true)
  assert.equal(tap(push('a', '/quizzes/7')), false)
  tap(push('b', null))
  assert.equal(tap(null), false)
  assert.deepEqual(links, ['/quizzes/7', '/notifications'])
})
