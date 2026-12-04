import { describe, expect, it } from 'vitest'
import { parse } from '@djot/djot'
import { importDocument } from '../src/index.ts'
import { parseDjot } from '../src/djot-tree.ts'

const imported = (input: string) => importDocument(input, { from: 'djot' }).source

describe('Djot named div class order (carve-js#6206)', () => {
  it.each([
    ['single class', '{.foo}\n::: sidebar\nx\n:::\n', '{.foo}\n::: sidebar\nx\n:::\n'],
    ['multiple classes and attributes', '{.foo .bar #i key=v}\n::: sidebar\nx\n:::\n',
      '{#i .foo .bar key=v}\n::: sidebar\nx\n:::\n'],
    ['id and key without a class', '{#i key=one}\n::: panel\nx\n:::\n',
      '{#i key=one}\n::: panel\nx\n:::\n'],
    ['nested div', ':::: outer\n{.inner-extra #i k=v}\n::: inner\ny\n:::\n::::\n',
      ':::: outer\n{#i .inner-extra k=v}\n::: inner\ny\n:::\n::::\n'],
    ['nested attributed divs', '{.outside}\n:::: outer\n{.inside}\n::: inner\ny\n:::\n::::\n',
      '{.outside}\n:::: outer\n{.inside}\n::: inner\ny\n:::\n::::\n'],
    ['quote', '> {.foo}\n> ::: sidebar\n> x\n> :::\n',
      '> {.foo}\n> ::: sidebar\n> x\n> :::\n'],
    ['list', '- {.foo}\n  ::: sidebar\n  x\n  :::\n',
      '- {.foo}\n  ::: sidebar\n  x\n  :::\n'],
  ])('%s', (_name, input, expected) => {
    expect(imported(input)).toBe(expected)
  })

  it('keeps class order on other blocks', () => {
    expect(imported('{.foo .bar}\nx\n')).toBe('{.foo .bar}\nx\n')
  })

  it('keeps the public Djot tree equal to the upstream tree', () => {
    const input = '{.foo}\n::: sidebar\nx\n:::\n'
    expect(parseDjot(input)).toStrictEqual(parse(input))
  })
})
