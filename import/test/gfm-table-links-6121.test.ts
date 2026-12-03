import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

const gfm = (source: string): string => importDocument(source, { from: 'gfm' }).source
const cell = (content: string): string => gfm(`[a|b]: /u\n\n| ${content} |\n|---|\n`).split('\n')[0]!

describe('GFM table references with an escaped pipe (carve-js#6121)', () => {
  it('links the collapsed, shortcut and image forms', () => {
    expect(gfm('[a|b]: /u\n\n| [a\\|b][] | [a\\|b] | ![a\\|b][] |\n|---|---|---|\n'))
      .toBe('|= [a\\|b](/u) |= [a\\|b](/u) |= ![a\\|b](/u) |\n\n[a|b]: /u\n')
  })

  it.each([
    ['![a\\|b]', '![a\\|b](/u)'],
    ['*[A\\|B]*', '/[A\\|B](/u)/'],
    ['x][a\\|b]', 'x][a\\|b](/u)'],
    ['[t](/x)[a\\|b]', '[t](/x)[a\\|b](/u)'],
    ['[[in](/x)][a\\|b]', '\\[[in](/x)][a\\|b](/u)'],
    ['\\[a\\|b]', '\\[a\\|b]'],
    ['`[a\\|b]`', '`[a|b]`'],
  ])('reads %s in a cell', (source, expected) => {
    expect(cell(source)).toBe(`|= ${expected} |`)
  })

  it('tells an escaped pipe in the definition from a plain one', () => {
    expect(gfm('[c\\|d]: /e\n\n| [c\\|d] | [c\\\\|d] | [x][c\\\\|d] |\n|---|---|---|\n'))
      .toBe('|= \\[c\\|d] |= [c\\|d](/e) |= [x](/e) |\n\n[c|d]: /e\n')
  })

  it('keeps a label that spells its pipe as a character reference apart', () => {
    expect(gfm('[a&#124;b]: /v\n\n[a|b]: /u\n\n| [t][a\\|b] | [t][a&#124;b] |\n|---|---|\n')).toContain('|= [t](/u) |= [t](/v) |')
  })

  it('reads a code span and an escaped bracket in the label', () => {
    expect(gfm('[`a|b`]: /u\n\n| [`a\\|b`] |\n|---|\n')).toContain('|= [`a|b`](/u) |')
    expect(gfm('[g\\]|h]: /u\n\n| [g\\]\\|h] |\n|---|\n')).toContain('|= [g\\]\\|h](/u) |')
  })

  it('finds the definition on a list marker line', () => {
    expect(gfm('- [a|b]: /u\n\n| [a\\|b] |\n|---|\n')).toContain('|= [a\\|b](/u) |')
    expect(gfm('- [^a|b]: N\n\n| T[^a\\|b] |\n|---|\n')).toContain('|= T[^a%7Cb] |')
  })

  it('keeps the references outside the table', () => {
    const prose = '[a|b] [a|b][] [y][a|b] x][a|b] \\[a\\|b]'
    expect(gfm(`[a|b]: /u\n\n| [a\\|b] |\n|---|\n\n${prose}\n`))
      .toBe('|= [a\\|b](/u) |\n\n[a|b] [a|b][] [y][a|b] x][a|b] \\[a|b]\n\n[a|b]: /u\n')
    expect(gfm('[a|b c]: /u\n\n| [a\\|b c] |\n|---|\n\nx [a|b\nc] y\n')).toContain('x [a|b\nc][a|b c] y')
  })
})
