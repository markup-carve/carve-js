import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { parse } from '../src/index.ts'
import { toMarkdown } from '../src/export/index.ts'

const HOSTS: readonly string[] = ['![one](a.png)', '```\nc\n```', '> q', '| a |']

function group(host: string, caption: string): string {
  return `::: figure\n${host}\n^ ${caption}\n:::\n^ Figure #: Group\n`
}

describe('Markdown export keeps a safe hash in a panel caption (carve#7081)', () => {
  // Port of carve-rs 0.1.14 tests/a_panel_caption_number_stays_literal.rs, the_non_html_targets_agree.
  it('writes the released 0.1 output', () => {
    expect(toMarkdown(parse(group('![one](a.png)', 'Panel #: One'))).output)
      .toBe('![one](a.png)\n\n*Panel #: One*\n\n**Figure 1: Group**\n')
  })

  it('escapes the hash only where it would open an ATX heading, and reads back without a heading', () => {
    const leads = ['', 'Panel ', 'A ', 'x: ', '(', '*b* ', '`c` ']
    const trails = ['', ': One', ' One', ':', ' #', '.', '\tx', ' # y']
    let checked = 0
    for (const host of HOSTS) {
      for (const lead of leads) {
        for (const trail of trails) {
          const source = group(host, `${lead}#${trail}`)
          const output = toMarkdown(parse(source)).output
          for (const line of output.split('\n')) {
            const at = line.indexOf('\\#')
            if (at !== -1) expect(line, source).toMatch(/^\\#(?:[ \t]|$)/u)
          }
          const readBack = parse(importDocument(output, { from: 'gfm' }).source)
          expect(readBack.children.some(node => node.type === 'heading'), source).toBe(false)
          checked++
        }
      }
    }
    expect(checked).toBe(224)
  })

  it('keeps every caption of a flattened panel from starting another Markdown block', () => {
    const starters = ['#', '# x', '## y', '- x', '+ x', '> x', '1. x', '***']
    let checked = 0
    for (const starter of starters) {
      for (let pad = 0; pad < 36; pad++) {
        const source = group('| a |', `${starter}${' z'.repeat(pad)}`)
        const output = toMarkdown(parse(source)).output
        const readBack = parse(importDocument(output, { from: 'gfm' }).source)
        expect(readBack.children.map(node => node.type), source).toEqual(['table', 'paragraph', 'paragraph'])
        checked++
      }
    }
    expect(checked).toBe(288)
  })
})
