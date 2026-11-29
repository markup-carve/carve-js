import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('Markdown export preserves whitespace before closing hashes (carve#7078)', () => {
  // Port of carve-rs 0.1.14 tests/a_headings_trailing_hash_run_is_escaped.rs,
  // a_tab_before_the_run_is_escaped_too.
  it('keeps the tab in the released 0.1 assertion', () => {
    expect(toMarkdown(parse('= a\t##\n')).output).toBe('# a\t\\##\n')
  })

  it('keeps authored spaces and tabs across heading levels and hash-run lengths', () => {
    const gaps = [' ', '\t', '  ', '\t\t', ' \t ', '\t \t']
    let checked = 0
    for (let level = 1; level <= 6; level++) {
      for (const gap of gaps) {
        for (let length = 1; length <= 14; length++) {
          const hashes = '#'.repeat(length)
          const source = `${'='.repeat(level)} a${gap}${hashes}\n`
          const expected = `${'#'.repeat(level)} a${gap}\\${hashes}\n`
          expect(toMarkdown(parse(source)).output, source).toBe(expected)
          checked++
        }
      }
    }
    expect(checked).toBe(504)
  })

  it('reads the exported heading text back through GFM import', () => {
    for (const gap of [' ', '\t', '  ', '\t\t', ' \t ', '\t \t']) {
      const source = `= a${gap}##\n`
      const exported = toMarkdown(parse(source)).output
      const imported = parse(importDocument(exported, { from: 'gfm' }).source)
      expect(imported.children[0]).toEqual(parse(source).children[0])
    }
  })
})
