import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const gfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#5907: a code span wrapped onto an indented continuation line', () => {
  it('drops the continuation line indentation, as a paragraph does (CommonMark 4.8)', () => {
    expect(gfm('x `foo\n  bar`\n')).toBe('x `foo bar`\n')
    expect(gfm('x `foo\n\t\tbar`\n')).toBe('x `foo bar`\n')
    expect(gfm('> x `foo\n>   bar`\n')).toBe('> x `foo bar`\n')
    expect(gfm('x ``foo\n   b`ar``\n')).toBe('x ``foo b`ar``\n')
    expect(importDocument('x `foo\n  bar`\n', { from: 'markdown' }).source).toBe('x `foo bar`\n')
  })

  it('keeps whitespace that is not at a line start', () => {
    expect(gfm('a `foo  \n  bar` b\n')).toBe('a `foo   bar` b\n')
    expect(gfm('x `  foo` y\n')).toBe('x `  foo` y\n')
    expect(gfm('`a`\n`  b`\n')).toBe('`a`\n`  b`\n')
    expect(gfm('| `a\\|b` |\n|---|\n| `c  d` |\n')).toContain('`c  d`')
  })

  it('drops it inside an abbreviation definition', () => {
    expect(gfm('> *[A]: `foo\n>  bar`\n\n> A\n')).toBe('>\n\n*[A]: `foo bar`\n\n> A\n')
  })
})
