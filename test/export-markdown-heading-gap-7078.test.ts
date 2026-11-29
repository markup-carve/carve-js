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

  it('folds tree text line breaks without starting another Markdown block', () => {
    const tree = parse('= placeholder\n')
    const heading = tree.children[0]
    if (heading?.type !== 'heading' || heading.children[0]?.type !== 'text') throw new Error('expected heading text')
    heading.children[0].value = 'a\n# b'
    for (const from of ['markdown', 'gfm'] as const) {
      const output = toMarkdown(tree).output
      expect(output).toBe('# a # b\n')
      const readBack = parse(importDocument(output, { from }).source)
      expect(readBack.children).toHaveLength(1)
      expect(readBack.children[0]).toMatchObject({ type: 'heading', level: 1,
        children: [{ type: 'text', value: 'a # b' }] })
    }
  })

  it('reads back 504 headings with embedded breaks and block-looking followers', () => {
    const followers = ['#', '##', '>', '-', '1.', '```', '|']
    const gaps = ['', ' ', '\t', ' \t']
    const breaks = ['\n', '\r\n', '\n\n']
    let checked = 0
    for (let level = 1; level <= 6; level++) {
      for (const follower of followers) {
        for (const gap of gaps) {
          for (const lineBreak of breaks) {
            const tree = parse(`${'='.repeat(level)} placeholder\n`)
            const heading = tree.children[0]
            if (heading?.type !== 'heading' || heading.children[0]?.type !== 'text') throw new Error('expected heading text')
            heading.children[0].value = `a${gap}${lineBreak}${follower} b`
            const output = toMarkdown(tree).output
            expect(output.split('\n'), `${level}/${follower}/${JSON.stringify(gap)}/${JSON.stringify(lineBreak)}`).toHaveLength(2)
            expect(output.startsWith(`${'#'.repeat(level)} a${gap} `)).toBe(true)
            const readBack = parse(importDocument(output, { from: 'gfm' }).source)
            expect(readBack.children).toHaveLength(1)
            expect(readBack.children[0]).toMatchObject({ type: 'heading', level,
              children: [{ type: 'text', value: `a${gap} ${follower} b` }] })
            checked++
          }
        }
      }
    }
    expect(checked).toBe(504)
  })
})
