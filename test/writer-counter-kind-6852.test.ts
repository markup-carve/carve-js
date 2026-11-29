// carve#6852: a pair's position alone does not report a repair kind when its reference key changed.
import { expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { counterReadsBack } from '../src/write-counter-model.ts'
import { createWriter } from '../src/write-state.ts'

const forms = [
  '[[[a *[a][]*[x]: /u',
  'x [[[a *[a][]*[x]: /u',
  '[[[a {*x*} *[a][]*[x]: /u',
  '[[a *[a][]*[x]: /u',
  '[[[a *[a][]* [x]: /u',
  '[[[a /x/ *[a][]*[x]: /u',
]

it('leaves unmodeled tree fields to the tree comparison', () => {
  const writer = createWriter(null, false)
  const paragraph = { type: 'paragraph' as const, children: [
    { type: 'text' as const, value: 'a', metadata: { title: [{ type: 'text' as const, value: 'T' }] } },
  ] }
  expect(counterReadsBack(writer, paragraph, ['a'])).toBeNull()
  expect(counterReadsBack(writer, { ...paragraph, metadata: { title: [{ type: 'text', value: 'T' }] } }, ['a'])).toBeNull()
})

it('checks reference keys and alignment before reporting kinds across long nested paragraphs', () => {
  const previous = process.env.CARVE_COUNTER_CHECK
  process.env.CARVE_COUNTER_CHECK = '1'
  try {
    let seed = 0x6852c
    for (let sample = 0; sample < 300; sample++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const line = forms[seed % forms.length]!
      const count = 100 + ((seed >>> 8) % 201)
      const source = `${line}\n`.repeat(count)
      const document = parse(source)
      expect(document.children.length, `blocks ${sample}`).toBe(1)
      expect(() => writeTreeWithStats(document, undefined, 'plan'), `sample ${sample}`).not.toThrow()
    }
  } finally {
    if (previous === undefined) delete process.env.CARVE_COUNTER_CHECK
    else process.env.CARVE_COUNTER_CHECK = previous
  }
}, 120_000)
