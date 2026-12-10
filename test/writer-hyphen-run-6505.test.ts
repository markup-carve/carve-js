import { describe, expect, it } from 'vitest'
import { type Inline, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph, text } from './support/tree.ts'

const enDash: Inline = { type: 'smart_punctuation', kind: 'en_dash', glyph: '–', source: '--' }
const emDash: Inline = { type: 'smart_punctuation', kind: 'em_dash', glyph: '—', source: '---' }

function written(children: Inline[]): string {
  const tree = documentOf(paragraph(...children))
  const result = writeWithDiagnostics(tree)
  expect(result.diagnostics).toEqual([])
  expect(treesEqual(parse(result.source), tree)).toBe(true)
  return result.source
}

describe('C2-W-099: one pass over a hyphen run (carve-js#6505)', () => {
  it('keeps the second-hyphen escape for long runs', () => {
    expect(written([text('-'.repeat(8))])).toBe('-\\--\\--\\--\\-\n')
    for (const length of [1, 2, 3, 7, 31, 256, 4096]) {
      expect(written([text('-'.repeat(length))]).endsWith('\n')).toBe(true)
    }
  })

  it('joins runs across text leaves, including empty leaves, in inline containers', () => {
    expect(written([text('-'), text(''), text('--')])).toBe('\\-\\--\n')
    for (const length of [2, 3, 8, 64]) {
      const split = [text('-'), text(''), text('-'.repeat(length - 1))]
      for (const wrap of [(children: Inline[]) => children,
        (children: Inline[]) => [{ type: 'emphasis' as const, children }],
        (children: Inline[]) => [{ type: 'strong' as const, children }]]) {
        expect(written(wrap(split)).endsWith('\n')).toBe(true)
      }
    }
  })

  it('keeps written smart dashes as separate run boundaries', () => {
    for (const dash of [enDash, emDash]) {
      expect(written([text('-'), text('-'), dash])).toBe(written([text('--'), dash]))
      expect(written([dash, text('-'), text('-')])).toBe(written([dash, text('--')]))
    }
  })

  it('keeps separate run positions when one text node occurs twice', () => {
    const shared = text('-')
    expect(written([text('-'), shared, text('-'), shared])).toBe('-\\-\\-\\-\n')
  })
})
