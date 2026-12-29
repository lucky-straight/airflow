import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chiefOf, chiefText, partOf, partsIn, partText, whereText, withOne } from '../src/shared/roles.ts'

const team = (): { id: string; name: string; text: string }[] => {
  const parts = [partOf('web', 'Screens', ['web']), partOf('api', 'Server (and database)', ['api', 'api-goose']), partOf('docs', '', [])].join('\n')
  return [['c', 'coord'], ['w', 'web'], ['a', 'api']].map(([id, name]) => ({ id, name, text: [name === 'coord' ? chiefText('shop', 'coord') : partText('#' + name, 'shop', 'coord', 'Marta'), parts, whereText(true)].join('\n\n') }))
}
test('the coordinator is the one the others take work from', () => {
  const all = team()
  assert.equal(chiefOf(all), 'c'); assert.equal(chiefOf([...all].reverse()), 'c')
  assert.equal(chiefOf([]), null); assert.equal(chiefOf([all[0]]), null)
  assert.equal(chiefOf([{ id: 'x', name: 'co', text: 'nobody' }, ...all]), 'c', 'a name that is the beginning of another one is not a call')
})
test('one more agent is a line in every role, and the rest of the text stays as it was', () => {
  for (const { text } of team()) {
    const next = withOne(text, 'tests', 'Tests and bugs', 'tests')
    assert.deepEqual(partsIn(next), [...partsIn(text), '- #tests: Tests and bugs (@tests)'])
    assert.equal(next.replace('\n- #tests: Tests and bugs (@tests)', ''), text)
    assert.equal(withOne(next, 'tests', 'Tests and bugs', 'tests'), next, 'twice is like once')
  }
  const text = team()[0].text
  assert.ok(partsIn(withOne(text, 'api', 'x', 'pixel')).includes('- #api: Server (and database) (@api, @api-goose, @pixel)'), 'next to whoever is in the channel')
  assert.ok(partsIn(withOne(text, 'docs', 'x', 'pixel')).includes('- #docs (@pixel)'), 'in a channel where nobody was')
  assert.equal(partsIn(withOne(text, 'ap', '', 'pixel')).length, 4, 'another channel with a similar name is another one')
  assert.equal(withOne('Only words', 'api', '', 'pixel'), 'Only words\n\n- #api (@pixel)')
})
