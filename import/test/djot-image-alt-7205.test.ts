import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const cases: [string, string][] = [
  ['![x][missing]{alt="custom"}', '![x][missing]{alt=custom}\n'],
  ['![x][]{alt="custom"}', '![x][]{alt=custom}\n'],
  ['![x][missing]{.c alt="custom"}', '![x][missing]{.c alt=custom}\n'],
  ['> ![x][missing]{alt="custom"}', '> ![x][missing]{alt=custom}\n'],
  ['- ![x][missing]{alt="custom"}', '- ![x][missing]{alt=custom}\n'],
  ['a ![x][missing]{alt="custom"} z', 'a ![x][missing]{alt=custom} z\n'],
  ['![x][known]{alt="custom"}\n\n[known]: /u', '![x](/u){alt=custom}\n'],
  ['![x](/u){alt="custom"}', '![x](/u){alt=custom}\n'],
  ['![x][missing]{data-carve-djot-alt=own alt=custom}',
    '![x][missing]{data-carve-djot-alt=own alt=custom}\n'],
  ['![x][missing]{data-carve-djot-alt=own}', '![x][missing]{data-carve-djot-alt=own}\n'],
  ['![x][missing]{DATA-CARVE-DJOT-ALT=own alt=custom}',
    '![x][missing]{data-carve-djot-alt=own alt=custom}\n'],
]

describe('carve#7205: a Djot image keeps an authored alt attribute apart from its label', () => {
  it.each(cases)('imports %j', (input, expected) => {
    const result = importDocument(input, { from: 'djot' })
    expect(result.source).toBe(expected)
    expect(result.diagnostics.map(entry => entry.code)).toEqual(
      input.includes('![x](') || input.includes('[known]:') ? [] : ['structure-unspellable'],
    )
  })

  it('keeps the label and authored alt as distinct image fields', () => {
    const result = importDocument('![x][missing]{alt="custom"}', { from: 'djot' })
    expect(result.document.children[0]).toMatchObject({ children: [{ type: 'image', alt: 'x',
      attrs: { keyValues: [['alt', 'custom']] } }] })
  })

  it('keeps the HTML route independent of the Djot carrier', () => {
    const result = importDocument('<p><img alt="x" data-carve-djot-alt="custom"></p>', { from: 'html' })
    expect(result.document.children[0]).toMatchObject({ children: [{ type: 'image', alt: 'x',
      attrs: { keyValues: [['data-carve-djot-alt', 'custom']] } }] })
  })
})
