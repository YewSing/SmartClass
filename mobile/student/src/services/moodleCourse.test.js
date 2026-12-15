import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moduleIcon, moduleLabel, isLabel, moduleAction, fileSizeLabel, fileMeta, initiallyOpen } from './moodleCourse.js'

test('module icons and labels fall back for unknown types', () => {
  assert.equal(moduleIcon('resource'), 'document-text-outline')
  assert.equal(moduleIcon('h5pactivity'), 'cube-outline')
  assert.equal(moduleLabel('assign'), 'Assignment')
  assert.equal(moduleLabel('h5pactivity'), '')
})

test('module action: file in the app, link to SPeCTRUM, labels do nothing', () => {
  assert.equal(moduleAction({ type: 'resource', file: { name: 'a.pdf' }, url: 'http://m/x' }), 'file')
  assert.equal(moduleAction({ type: 'forum', file: null, url: 'https://spectrum/mod/forum/view.php?id=1' }), 'link')
  assert.equal(moduleAction({ type: 'label', file: null, url: null }), null)
  assert.equal(isLabel({ type: 'label' }), true)
  assert.equal(moduleAction({ type: 'page', file: null, url: 'javascript:alert(1)' }), null)
  assert.equal(moduleAction(null), null)
})

test('file size and meta', () => {
  assert.equal(fileSizeLabel(0), '')
  assert.equal(fileSizeLabel(512), '512 B')
  assert.equal(fileSizeLabel(2048), '2 KB')
  assert.equal(fileSizeLabel(2.5 * 1024 * 1024), '2.5 MB')
  assert.equal(fileMeta({ name: 'w1.pdf', mimetype: 'application/pdf', size: 2048 }), 'PDF · 2 KB')
  assert.equal(fileMeta({ name: 'notes.txt', mimetype: 'text/plain', size: 0 }), 'TXT')
  assert.equal(fileMeta(null), '')
})

test('the first sections with content start open', () => {
  const sections = [{ id: 1, modules: [{}] }, { id: 2, modules: [] }, { id: 3, modules: [{}] }, { id: 4, modules: [{}] }]
  assert.deepEqual([...initiallyOpen(sections)], [1, 3])
  assert.deepEqual([...initiallyOpen(null)], [])
})
