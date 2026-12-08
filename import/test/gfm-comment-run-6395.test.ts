// carve-js#6395: the whole run of line comments that opens an item with siblings leaves the paragraph, as `fmt` writes it (C2-W-002).
import { describe, expect, it } from 'vitest'
import { format } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const CASES: [name: string, input: string, source: string][] = [
  ['two comments', '- <!-- c -->\n  <!-- d -->\n  y\n- z\n', '- %% c\n  %% d\n\n  y\n- z\n'],
  ['three comments', '- <!-- c -->\n  <!-- d -->\n  <!-- e -->\n  y\n- z\n', '- %% c\n  %% d\n  %% e\n\n  y\n- z\n'],
  ['a later item', '- z\n- <!-- c -->\n  <!-- d -->\n  y\n', '- z\n- %% c\n  %% d\n\n  y\n'],
  ['an ordered list', '1. <!-- c -->\n   <!-- d -->\n   y\n1. z\n', '. %% c\n  %% d\n\n  y\n. z\n'],
  ['a quoted list', '> - <!-- c -->\n>   <!-- d -->\n>   y\n> - z\n', '> - %% c\n>   %% d\n>\n>   y\n> - z\n'],
  ['only comments', '- <!-- c -->\n  <!-- d -->\n- z\n', '- %% c\n  %% d\n- z\n'],
  ['an inline comment after the run', '- <!-- c -->\n  <!-- d -->\n  y <!-- e -->\n- z\n',
    '- %% c\n  %% d\n\n  y `<!-- e -->`{=html}\n- z\n'],
]

describe('a run of GFM comments that opens a list item', () => {
  it.each(CASES)('%s', (_name, input, source) => {
    const imported = importDocument(input, { from: 'gfm' }).source
    expect(imported).toBe(source)
    expect(format(imported)).toBe(imported)
  })
})
