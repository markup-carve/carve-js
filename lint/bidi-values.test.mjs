import { expect, it } from 'vitest'
import { lint } from './lint.ts'

const controls = source => lint(source).filter(entry => entry.code === 'bidi-control-in-source').map(entry => entry.range)

it('ignores discarded fence syntax even without a body (#6684)', () => {
  expect(lint('```\u202e').map(entry => entry.code)).toEqual(['unclosed-code-fence', 'fence-title-syntax'])
  expect(controls('```\u202e\n\u202e\n```\n^ \u202e')).toEqual([
    { startOffset: 7, endOffset: 10 }, { startOffset: 17, endOffset: 20 },
  ])
})

it('matches only controls in code values, even if a suffix repeats the same control (carve#8392)', () => {
  expect(controls('`a`{k="\u202e"}')).toEqual([])
  expect(controls('`a\u202e`{k="\u202e"}')).toEqual([{ startOffset: 2, endOffset: 5 }])
  expect(controls('$`a`{k="\u2066"}')).toEqual([])
  expect(controls('{k="\u202e"}\n```\n\u202e\n```')).toEqual([{ startOffset: 14, endOffset: 17 }])
})
