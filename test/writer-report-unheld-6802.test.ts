import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { format, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'

describe('C2-W-088: a round reports the constructs behind the place its comparison stopped (carve#6802)', () => {
  it('escapes every potential `*` opener of the paragraph past the inline depth cap', () => {
    const source = '[a *[a][x]*[x]: /u\n'.repeat(122)
    const written = format(source)
    // C2-W-146 escapes the unclosed slash on the penultimate line (carve#8355).
    expect(written.split('\n')[120]).toContain(': \\/u')
    expect(written.length).toBe(2621)
    expect(createHash('sha256').update(written).digest('hex').slice(0, 16)).toBe('9325f7efec9df8b9')
    expect(written.split('\n').slice(99, 101)).toEqual(['[a \\*\\[a][x]\\*\\[x\\]: /u', '\\[a \\*\\[a][x]*\\[x\\]: /u'])
    expect(treesEqual(parse(written), parse(source))).toBe(true)
    expect(format(written)).toBe(written)
  })

  it('finds the openers behind a character outside the basic plane', () => {
    const source = '\u{1F600} [a *[a][x]*[x]: /u\n'.repeat(122)
    const written = format(source)
    expect(written.split('\n')[99]).toBe('\u{1F600} [a \\*\\[a][x]\\*\\[x\\]: /u')
    expect(treesEqual(parse(written), parse(source))).toBe(true)
    expect(format(written)).toBe(written)
  })

  it('keeps the round result stable across explicit and collapsed references in a quote', () => {
    const lines = Array.from({ length: 110 }, (_, at) =>
      `> [a *[a]${at % 7 === 0 ? '[]' : '[x]'}*[x]: /u`)
    lines[0] = '> [a  *[a](u)*[x]: /u'
    lines[13] = '> ![a *[a][x]*[x]: /u'
    lines[28] = '> [a *\\[a][x]*[x]: /u'
    const source = `${lines.join('\n')}\n`
    const written = format(source)
    expect(treesEqual(parse(written), parse(source))).toBe(true)
    expect(format(written)).toBe(written)
  })

  it('keeps the case-eight closer repair beside a caret opener in a supplied tree', () => {
    const source = '^\\[ ] ^[x [^[b]\\]][]]\n'
    const written = writeWithDiagnostics(parse(source))
    expect(written.diagnostics).toEqual([])
    expect(written.source).toBe(source)
  })
})
