// markup-carve/carve#8737 (C2-W-166): which other backslashes a written source may hold beside the one a case states.
import { describe, expect, it } from 'vitest'
import { type Engine, reportsExactly, sourceConforms } from '../scripts/written-source.ts'
import { formatWithDiagnostics, parse, treesEqual } from '../src/index.ts'

const same = () => true
// `fmt` keeps the backslashes under test, as an engine that writes them does.
const stable: Engine = { stable: () => true, sameTree: (a, b) => treesEqual(parse(a), parse(b)) }

function conforms(expected: string, written: string): boolean {
  return sourceConforms(expected, written, same, {}, stable)
}

describe('C2-W-166: the written source of a case', () => {
  it('takes other backslashes where the text needs a repair', () => {
    expect(conforms('\\*x*\n', '\\*x\\*\n')).toBe(true)
    expect(conforms('\\*x*\n', '*x\\*\n')).toBe(true)
    expect(conforms('[\\[x\\[^](u)\n', '[\\[x[^](u)\n')).toBe(true)
    // Backticks in two paragraphs are no code span.
    expect(conforms('a ` *x\\*\n\nb `\n', 'a ` \\*x*\n\nb `\n')).toBe(true)
  })

  it('refuses a needless backslash', () => {
    expect(conforms('a (b)\n', 'a \\(b)\n')).toBe(false)
    // Beside a code span, a literal backslash and a paragraph that needs a repair.
    expect(conforms('a `\\*` b!\n', 'a `\\*` b\\!\n')).toBe(false)
    expect(conforms('a \\\\* b!\n', 'a \\\\* b\\!\n')).toBe(false)
    expect(conforms('\\*x*\n\na (b)\n', '\\*x*\n\na \\(b)\n')).toBe(false)
    // Beside a list item that needs a repair, and above a comment line that holds a backslash.
    expect(conforms('- \\*x*\n- a (b)\n', '- \\*x*\n- a \\(b)\n')).toBe(false)
    expect(conforms('a (b)\n%% \\*\n', 'a \\(b)\n%% \\*\n')).toBe(false)
  })

  it('refuses to leave out an escape the case states where the bare text reads back', () => {
    expect(conforms('a \\(b)\n', 'a (b)\n')).toBe(false)
    expect(conforms('\\*x*\n\na \\(b)\n', '\\*x*\n\na (b)\n')).toBe(false)
  })

  it('counts no escape outside the text as a repair', () => {
    expect(conforms('[x](a\\)b) a \\(b)\n', '[x](a\\)b) a (b)\n')).toBe(false)
    expect(conforms('[x]{k="a\\"b"} a \\(b)\n', '[x]{k="a\\"b"} a (b)\n')).toBe(false)
    expect(conforms('> \\*x*\n>\n> a \\(b)\n', '> \\*x*\n>\n> a (b)\n')).toBe(false)
  })

  it('takes a parse warning for no loss', () => {
    const warned = '*x\\*\n\n{#x}\na\n\n{#x}\nb\n'
    const { source, diagnostics } = formatWithDiagnostics(warned)
    expect(diagnostics.map(({ code }) => code)).toContain('duplicate-id')
    expect(sourceConforms(warned, source, same)).toBe(true)
  })

  it('refuses another tree and other bytes', () => {
    expect(conforms('\\*x*\n', '*x*\n')).toBe(false)
    expect(conforms('\\*x*\n', '\\*x* \n')).toBe(false)
  })

  it('refuses an output that a second fmt changes', () => {
    expect(formatWithDiagnostics('\\*x\\*\n').source).toBe('\\*x*\n')
    expect(sourceConforms('\\*x*\n', '\\*x\\*\n', same)).toBe(false)
  })

  it('refuses a different loss, but not under the same bytes', () => {
    expect(sourceConforms('\\*x*\n', '\\*x\\*\n', () => false, {}, stable)).toBe(false)
    expect(sourceConforms('\\*x*\n', '\\*x*\n', () => false, {}, stable)).toBe(true)
  })

  it('counts each loss once', () => {
    const matches = (entry: string, wanted: string) => entry === wanted
    expect(reportsExactly(['a', 'b'], ['b', 'a'], matches)).toBe(true)
    for (const reported of [[], ['a'], ['a', 'a'], ['a', 'b', 'b'], ['a', 'c']]) {
      expect(reportsExactly(reported, ['a', 'b'], matches)).toBe(false)
    }
    // An entry that fits both reports leaves the right one to the other.
    const fits = (entry: string, wanted: string) => entry.startsWith(wanted)
    expect(reportsExactly(['a1', 'a2'], ['a', 'a1'], fits)).toBe(true)
    expect(reportsExactly(['a1', 'a2'], ['a1', 'a1'], fits)).toBe(false)
  })
})
