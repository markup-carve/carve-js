import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const source = (input: string): string => importDocument(input, { from: 'djot' }).source

describe('carve#7600: unmatched Djot captions retain their text', () => {
  it.each([
    ['^ cap\n', '\\^ cap\n'],
    ['Text before\n\n^ 1 My footnote text\n\nafter\n', 'Text before\n\n\\^ 1 My footnote text\n\nafter\n'],
    ['# h\n^ cap\n', '= h\n\n\\^ cap\n'],
    ['> q\n^ cap\n', '> q\n\n\\^ cap\n'],
    ['![i](u)\n\n^ cap\n', '![i](u)\n\n\\^ cap\n'],
    ['- x\n  ^ cap\n', '- x\n  \\^ cap\n'],
    ['> ^ cap\n', '> \\^ cap\n'],
    ['- ^ cap\n', '- \\^ cap\n'],
    ['> > ^ cap\n', '> > \\^ cap\n'],
  ])('keeps %j', (input, expected) => { expect(source(input)).toBe(expected) })

  it('keeps a table caption attached and a later detached caret paragraph', () => {
    expect(source('| a |\n|---|\n^ cap\n')).toBe('|= a |\n^ cap\n')
    expect(source('| a |\n|---|\n^ cap\n\n^\tmore\n')).toBe('|= a |\n^ cap\n\n^\tmore\n')
  })
})
