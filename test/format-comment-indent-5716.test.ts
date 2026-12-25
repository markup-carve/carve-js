import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'

// A lazy line ends the paragraph, so its own prefix says nothing about the indentation of the comment line.
const TAIL = '\\`/[\n. {\n `/'

// C2-W-003, C2-I-002: the indentation of a line inside a braced comment is not content, whatever container holds it.
describe('C2-W-003: a line of a braced comment keeps its place above a lazy line (carve-js#5716)', () => {
  it.each([
    ['an ordered item in a quote', `> 3) {%\n%}${TAIL}`, `> 3) {%\n>     %}${TAIL}\n`],
    ['a bullet item in a quote', `> - {%\n%}${TAIL}`, `> - {%\n>    %}${TAIL}\n`],
    ['a nested quote', `> > 3) {%\n%}${TAIL}`, `> > 3) {%\n> >     %}${TAIL}\n`],
    ['a definition', `> : {%\n%}${TAIL}`, '> : {%\n>  %}\\`/[\n> . {\n> \\`/\n'],
    ['a wide indentation', `> - {%\n>            a%}${TAIL}`, `> - {%\n>   a%}${TAIL}\n`],
    ['a task box, wider than its body column', `> - [ ] {%\n>            a%}${TAIL}`, `> - [ ] {%\n>   a%}${TAIL}\n`],
    ['a footnote, wider than its body column', `[^a]: {%\n            a%}${TAIL}`, `[^a]: {%\n  a%}${TAIL}\n`],
    ['item attributes', `> - {.k} {%\n>            a%}${TAIL}`, `> - {.k} {%\n>   a%}${TAIL}\n`],
  ])('%s', (_, source, expected) => {
    const out = formatWithDiagnostics(source)
    expect(out.diagnostics).toEqual([])
    expect(out.source).toBe(expected)
    expect(treesEqual(parse(out.source), parse(source))).toBe(true)
    expect(formatWithDiagnostics(out.source).source).toBe(out.source)
  })
})
