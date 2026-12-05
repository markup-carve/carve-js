import { describe, expect, it } from 'vitest'
import { treesEqual } from '../src/ast-json.ts'
import { format, parse } from '../src/index.ts'

describe('the footnote family of carve#7199', () => {
  // C2-W-079, C2-W-088: the trailing backslash is a hard break, and the authored source reads back.
  it.each([
    ['\\[^[\\`[`[[^]\\[]][]\\', '\\[^[\\`[`[[^]\\[]][]\\'],
    ['\\[^[\\`[`[[^]\\^]][]\\[\\', '\\[^[\\`[`[[^]\\^]][][\\'],
    ['a\n\\[^[\\`[`[[^]\\[]][]\\', 'a\n\\[^[\\`[`[[^]\\[]][]\\'],
    ['> \\[^[\\`[`[[^]\\[]][]\\', '> \\[^[\\`[`[[^]\\[]][]\\'],
    ['- \\[^[\\`[`[[^]\\[]][]\\', '- \\[^[\\`[`[[^]\\[]][]\\'],
  ])('writes the paragraph ending in a hard break %j with the Stage B spelling', (source, expected) => {
    expect(format(`${source}\n`)).toBe(`${expected}\n`)
  })

  // C2-W-075: a key difference of the temporary form is no loss, so every text `[` keeps the escape of its round.
  it('escapes the trailing bracket where the rounds lose only a key', () => {
    expect(format('\\[^[\\`[`[[^]`^[]][]][\n')).toBe('\\[^[\\`[`[[^]`^[]][]][\n')
  })

  // C2-W-003, C2-W-088: a link that does not form in the temporary form is a loss, whatever the authored reference.
  it.each([
    ['\\[^[\\`[`[[^]\\[]][a]\\[', '\\[^[\\`[`[[^]\\[]][a]['],
    ['\\[^[\\`[`[[^]\\[]][[]\\[', '\\[^[\\`[`[[^]\\[]][[]['],
    ['\\[^[\\`[`[[^]\\[][[]\\[', '\\[^[\\`[`[[^]\\[][[]['],
  ])('writes %j the same on every pass', (source, written) => {
    const first = format(`${source}\n`)
    expect(first).toBe(`${written}\n`)
    expect(format(first)).toBe(first)
    expect(treesEqual(parse(first), parse(`${source}\n`))).toBe(true)
  })
})
