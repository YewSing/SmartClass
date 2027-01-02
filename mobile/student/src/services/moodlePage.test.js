import test from 'node:test'
import assert from 'node:assert/strict'
import { isMoodleLoginUrl, safeMoodlePageUrl } from './moodlePage.js'

test('allows Moodle web pages over HTTP or HTTPS', () => {
  assert.equal(safeMoodlePageUrl('https://spectrum.um.edu.my/mod/assign/view.php?id=12'),
    'https://spectrum.um.edu.my/mod/assign/view.php?id=12')
  assert.equal(safeMoodlePageUrl('http://localhost:8080/course/view.php?id=12'),
    'http://localhost:8080/course/view.php?id=12')
})

test('rejects invalid URLs and non-web schemes', () => {
  assert.equal(safeMoodlePageUrl('javascript:alert(1)'), null)
  assert.equal(safeMoodlePageUrl('file:///etc/passwd'), null)
  assert.equal(safeMoodlePageUrl('not a url'), null)
  assert.equal(safeMoodlePageUrl('https://user:pass@example.com/'), null)
})

test('identifies Moodle login pages, including installations in subdirectories', () => {
  assert.equal(isMoodleLoginUrl('http://192.168.100.34:8080/login/index.php?testsession=1'), true)
  assert.equal(isMoodleLoginUrl('https://moodle.example/learning/login/'), true)
  assert.equal(isMoodleLoginUrl('https://moodle.example/course/view.php?id=7'), false)
  assert.equal(isMoodleLoginUrl('javascript:alert(1)'), false)
})
