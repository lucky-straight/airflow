import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyboardOf } from '../src/renderer/src/keyboard.ts'

const phone = { writing: true, scale: 1, tall: 760, inner: 760, seen: 760, top: 0 }
test('the box to write in stands on the keyboard, however the browser makes room for it', () => {
  assert.equal(keyboardOf(phone), null, 'no keyboard')
  // Safari: the page keeps its height, and may slide.
  assert.deepEqual(keyboardOf({ ...phone, seen: 420 }), { above: 0, keyboard: 340 })
  assert.deepEqual(keyboardOf({ ...phone, seen: 420, top: 200 }), { above: 200, keyboard: 140 })
  // Chrome on Android: the page is already smaller, nothing is left to cover.
  assert.deepEqual(keyboardOf({ ...phone, inner: 420, seen: 420 }), { above: 0, keyboard: 0 })
})
test('a bar of the browser, a zoom or a page nobody writes in are not a keyboard', () => {
  assert.equal(keyboardOf({ ...phone, seen: 700 }), null)
  assert.equal(keyboardOf({ ...phone, seen: 380, scale: 2 }), null)
  assert.equal(keyboardOf({ ...phone, seen: 420, writing: false }), null)
})
