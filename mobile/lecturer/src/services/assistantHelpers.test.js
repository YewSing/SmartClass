import assert from 'node:assert/strict'
import test from 'node:test'
import { appTag, materialsSummary, timeAgo } from './assistantHelpers.js'

test('the collapsed Materials header is empty while loading', () => {
  assert.equal(materialsSummary(null), '')
})

test('it says when there are no materials', () => {
  assert.equal(materialsSummary([]), 'none yet')
})

test('it counts files and the ones that are not indexed', () => {
  const mats = [{ status: 'indexed' }, { status: 'no_text' }, { status: 'indexed' }, { status: 'error' }]
  assert.equal(materialsSummary(mats), '4 files · 2 not ready')
})

test('it says all ready when every file is indexed', () => {
  assert.equal(materialsSummary([{ status: 'indexed' }]), '1 file · all ready')
})

test('answers about the app itself carry their own label, other answers none', () => {
  assert.equal(appTag({ source_type: 'app', payload: { app: 'help' } }).label, 'App help')
  assert.equal(appTag({ source_type: 'app', payload: { app: 'attendance' } }).label, 'From your SmartClass data')
  assert.equal(appTag({ source_type: 'course', payload: null }), null)
  assert.equal(appTag({ source_type: 'general' }), null)
})

test('the chat history says how long ago a chat was used, then its date', () => {
  const now = Date.parse('2027-01-01T04:00:00Z')
  assert.equal(timeAgo('2027-01-01T03:59:50Z', now), 'just now')
  assert.equal(timeAgo('2027-01-01T03:55:00Z', now), '5 min ago')
  assert.equal(timeAgo('2027-01-01T01:00:00Z', now), '3 h ago')
  assert.match(timeAgo('2026-12-28T04:00:00Z', now), /28 Dec/)
})
