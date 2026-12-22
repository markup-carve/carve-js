import { expect, it } from 'vitest'
import { lint } from './lint.ts'

const refused = source => lint(source).filter(entry => entry.code === 'plus-refused')

it('stops looking for a quote at an unmarked blank line (carve#8400)', () => {
  expect(refused('>\n\n+')).toEqual([])
  expect(refused('> words\n \t\n\n+')).toEqual([])
  expect(refused('> words\n>\n+')).toHaveLength(1)
})

it('reports a host refusal inside an item or quote through an intervening div (carve#8407)', () => {
  expect(refused('- :::\n x\n+')).toMatchObject([{ range: { startOffset: 9, endOffset: 10 } }])
  expect(refused('> :::\n> x\n+')).toHaveLength(1)
  expect(refused('::: box\nx\n+')).toEqual([])
})
