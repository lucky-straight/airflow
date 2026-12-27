import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { HARNESS_KINDS } from '../src/shared/harnesses.ts'

const root = join(import.meta.dirname, '..'), page = readFileSync(join(root, 'site/index.html'), 'utf8')

test('the site shows every harness that the app knows, with its logo', () => {
  const list = page.slice(page.indexOf('<details>'), page.indexOf('</details>'))
  const shown = [...list.matchAll(/src="harness\/([\w-]+)\.svg"[^>]*>([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`)
  assert.deepEqual(shown.sort(), HARNESS_KINDS.map((h) => `${h.kind} ${h.label}`).sort())
  for (const [, kind] of page.matchAll(/src="harness\/([\w-]+)\.svg"/g)) assert.ok(existsSync(join(root, `src/renderer/src/assets/harness/${kind}.svg`)), kind)
})

test('the community has one link, the same everywhere', () => {
  const links = ['site/index.html', 'README.md', 'SUPPORT.md'].map((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/https:\/\/airflow-net\.it\/join#[\w-]+\.[\w-]+/g)].map((m) => m[0]))
  // The README has it twice: in the button at the top and in the text.
  for (const found of links) assert.deepEqual([...new Set(found)], [links[0]![0]])
})
