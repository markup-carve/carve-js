import { describe, expect, it } from 'vitest'
import { fix, lint } from '../public/index.ts'

type FixOptions = Parameters<typeof fix>[1]

const bullets = { rules: { 'djot-plus-bullet': 'on' } } as FixOptions
const codes = (source: string): string[] => lint(source, bullets)
  .map(({ code, range }) => `${source.slice(0, range?.startOffset).split('\n').length}:${code}`)

describe('a fix above a pasted Markdown table', () => {
  it.each([
    ['the bullet that holds it', '+ | a |\n  |---|\n  | b |\n', '- | a |\n  |---|\n  | b |\n', { 'djot-plus-bullet': 1 }, 2],
    ['two bullets around it', '+ + | a |\n    |---|\n', '- - | a |\n    |---|\n', { 'djot-plus-bullet': 2 }, 2],
    ['a bullet in a quote', '> + | a |\n>   |---|\n>   | b |\n', '> - | a |\n>   |---|\n>   | b |\n', { 'djot-plus-bullet': 1 }, 2],
    ['a bullet with bold text in the table', '+ | **a** |\n  |---|\n', '- | *a* |\n  |---|\n',
      { 'djot-plus-bullet': 1, 'markdown-strong-double-star': 1 }, 2],
    ['other rules', '# t ##\n\n**b** ~~s~~\n\n| a |\n|---|\n', '# t\n\n*b* {~s~}\n\n| a |\n|---|\n',
      { 'heading-closing-hashes': 1, 'markdown-strong-double-star': 1, 'markdown-strikethrough-double-tilde': 1 }, 6],
  ])('rewrites %s and leaves the row reported', (_name, source, output, applied, line) => {
    expect(fix(source, bullets)).toEqual({ output, applied })
    expect(codes(output)).toEqual([`${line}:markdown-table-separator-row`])
  })

  it.each([
    ['a table in a quote', '> | a |\n> |---|\n> | b |\n'],
    ['a star bullet', '* | a |\n  |---|\n  | b |\n'],
  ])('has nothing to rewrite for %s', (_name, source) => {
    expect(fix(source, bullets)).toEqual({ output: source, applied: {} })
    expect(codes(source)).toEqual(['2:markdown-table-separator-row'])
  })

  it('still holds back a bullet that adds another finding', () => {
    const source = '+ | a | c |\n  | b |\n'
    expect(codes(source.replace('+', '-'))).toEqual(['2:table-row-cell-count'])
    expect(fix(source, bullets)).toEqual({ output: source, applied: {} })
  })
})
