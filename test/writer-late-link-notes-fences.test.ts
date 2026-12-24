// C2-W-088, C2-W-125, C2-W-033: which bracket takes the backslash beside a late link or a text note, and the fences
// around a restored lazy line.
import { describe, expect, it } from 'vitest'
import { format, lint, parse, render, write } from '../src/index.ts'

function keeps(source: string, expected: string): void {
  const written = format(source)
  expect(written).toBe(expected)
  expect(format(written)).toBe(expected)
  expect(render(written)).toBe(render(source))
}

describe('C2-W-088: a link that opens on a bracket of its own label reports the bracket kind (carve#8458)', () => {
  it.each([
    ['^[[\\[]()', '^\\[[\\[]()\n'],
    ['^[`[\\[x]()', '^\\[`[\\[x]()\n'],
    ['[z] ^[[\\[]()', '\\[z] ^\\[[\\[]()\n'],
    ['a [[\\[]()', 'a \\[[\\[]()\n'],
    ['a [\\[](u) b[c]', 'a [\\[](u) b\\[c]\n'],
  ])('escapes every text bracket of %j', (source, expected) => {
    keeps(source, expected)
    expect(write(parse(source))).toBe(expected)
  })

  it.each([
    // No text stands before the link.
    '[\\[][l][m]\n',
    'a *[\\[]()*\n',
    // The parse opens no link late here.
    'a [*\\[*]()\n',
    '^[[\\[x]{.a}\n',
  ])('keeps the other brackets of %j bare', (source) => { keeps(source, source) })
})

describe('C2-W-125 case eight: the closer of a text note takes the backslash, not its opener (#6779)', () => {
  it.each([
    '^[^[\\][x][^][]\n',
    '^[^[\\][x]*b*[^][]\n',
    '*^[^[\\][x]*[^][]\n',
    '^[^[^[\\][x][^][]\n',
    '^[^[\\] ^[b\\][x][^][]\n',
    '^[^[a]b\\][^][]\n',
  ])('writes %j without its source', (source) => {
    keeps(source, source)
    expect(write(parse(source))).toBe(source)
  })
})

describe('C2-W-033: a restored lazy line that leaves out a quote mark keeps the fences around it canonical (#6815)', () => {
  it.each([
    ['::: foo\n::: bar\n> - [\n- ][]\n', ':::: foo\n::: bar\n> - [\n- ][]\n:::\n::::\n'],
    ['::::: foo\n> - [\n- ][]\n', '::: foo\n> - [\n- ][]\n:::\n'],
    ['::::\n> - [\n- ][]\n\n:::\n', '::::\n> - [\n- ][]\n\n:::\n\n:::\n::::\n'],
    [':::::: foo\n> - [\n- ][]\n::::::\n', '::: foo\n> - [\n- ][]\n:::\n'],
    ['- ::: foo\n  > - [\n  - ][]\n- b\n', '- ::: foo\n  > - [\n  - ][]\n  :::\n- b\n'],
    ['> ::: foo\n> > - [\n> - ][]\n', '> ::: foo\n> > - [\n> - ][]\n> :::\n'],
    ['> > - [a\n> - b][]\n', '> > - [a\n> - b][]\n'],
    // A line that keeps its quote marks keeps the content column of the item (C2-W-024).
    ['::: foo\n> - [\n- ][]\n> x\n', '::: foo\n> - [\n- ][]\n>   x\n:::\n'],
    ['> > - [\n> - ][]\n> > x\n', '> > - [\n> - ][]\n> >   x\n'],
  ])('closes the fences of %j on the first pass', (source, expected) => {
    keeps(source, expected)
    const codes = lint(expected).map((found) => found.code)
    expect(codes).not.toContain('unclosed-container-fence')
    expect(codes).not.toContain('colon-fence-length-mismatch')
  })
})
