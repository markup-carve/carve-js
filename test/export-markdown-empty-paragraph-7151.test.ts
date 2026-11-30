// carve#7151: the Markdown export writes paragraphs that write nothing as 0.1.17 did.
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const md = (source: string, smartTypography?: boolean): string =>
  toMarkdown(parse(source), smartTypography === undefined ? {} : { smartTypography }).output

describe('a paragraph that writes nothing adds no blank lines (carve#7151)', () => {
  it('writes the ticket input', () => {
    expect(md('a\n\n{%%}\n\nb\n')).toBe('a\n\nb\n')
  })

  it('writes nothing inside an item or a quote', () => {
    expect(md('- a\n\n  {%%}\n\n  z\n')).toBe('- a\n\n  z\n')
    expect(md('> a\n>\n> {%%}\n>\n> b\n')).toBe('> a\n>\n> b\n')
  })
})
