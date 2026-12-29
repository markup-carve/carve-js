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
    ['a heading bullet above a list with it', '+ # h ##\n* | a |\n  |---|\n', '- # h\n* | a |\n  |---|\n',
      { 'djot-plus-bullet': 1, 'heading-closing-hashes': 1 }, 3],
    ['a bullet that holds a fence above it', '+ ```\n  x\n  ```\n\n> | a |\n> |---|\n', '- ```\n  x\n  ```\n\n> | a |\n> |---|\n',
      { 'djot-plus-bullet': 1 }, 6],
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

  it.each([
    ['above another bullet', '___\n> | a |\n> |---|\n\n+ ok\n', '___\n> | a |\n> |---|\n\n- ok\n', 1],
    ['below another bullet', '+ ok\n\n___\n> | a |\n> |---|\n', '- ok\n\n___\n> | a |\n> |---|\n', 1],
    ['below a bullet that holds a table', '+ | a |\n  |---|\n\n___\n> | a |\n> |---|\n',
      '- | a |\n  |---|\n\n___\n> | a |\n> |---|\n', 1],
    ['in a later paragraph of a bullet', '+ a\n\n  ___\n  > | a |\n  > |---|\n', '- a\n\n  ___\n  > | a |\n  > |---|\n', 1],
    ['directly below a bullet', '+ ok\n___\n> | a |\n> |---|\n', '- ok\n___\n> | a |\n> |---|\n', 1],
    ['at the start of a bullet', '+ ___\n  > | a |\n  > |---|\n', '- ___\n  > | a |\n  > |---|\n', 1],
    ['below a blank line of its quote', '___\n> x\n>\n> | b |\n> |---|\n\n+ ok\n', '___\n> x\n>\n> | b |\n> |---|\n\n- ok\n', 1],
    ['and another finding', '+ ok\n\n___\n> # h ##\n> | a |\n> |---|\n', '- ok\n\n___\n> # h ##\n> | a |\n> |---|\n', 1],
  ])('holds back a thematic break that shows a row %s', (_name, source, output, count) => {
    const options = { ...bullets, upgrade: true } as FixOptions
    expect(fix(source, options)).toEqual({ output, applied: { 'djot-plus-bullet': count } })
    expect(fix(output, options)).toEqual({ output, applied: {} })
  })

  it.each([
    ['that shows no row', '+ | a |\n  |---|\n\n___\n', '- | a |\n  |---|\n\n***\n', 1],
    ['that makes the line below it a bullet', '___\n+ | a |\n  |---|\n', '***\n- | a |\n  |---|\n', 1],
    ['above a table bullet and another bullet', 'x\n\n___\n+ | a |\n  |---|\n\n+ ok\n', 'x\n\n***\n- | a |\n  |---|\n\n- ok\n', 2],
  ])('rewrites a thematic break %s', (_name, source, output, count) => {
    const options = { ...bullets, upgrade: true } as FixOptions
    expect(fix(source, options)).toEqual({ output, applied: { 'djot-plus-bullet': count, 'thematic-break-spelling': 1 } })
  })

  it('still holds back a bullet that adds another finding', () => {
    const source = '+ | a | c |\n  | b |\n'
    expect(codes(source.replace('+', '-'))).toEqual(['2:table-row-cell-count'])
    expect(fix(source, bullets)).toEqual({ output: source, applied: {} })
  })
})
