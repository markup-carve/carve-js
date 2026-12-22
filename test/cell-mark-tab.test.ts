import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

const MARKS = ['<', '>', '~', '<^', '>~', '~v', '?^', '?~', '?v']
const escapeHtml = (text: string): string => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// C2-B-182, C2-I-028: a tab is neither an alignment mark nor a space between the parts of a block (CC-8350).
it.each(['', '='])('keeps a block of alignment marks and a tab as cell text behind "|%s"', header => {
  for (const mark of MARKS) {
    for (const gap of ['\t', ' \t', '\t ', '\t\t']) {
      const block = `{${mark}${gap}}`
      const html = render(`|${header}${block}|`)
      expect(html, block).toContain(`>${escapeHtml(block)}</t`)
      expect(html, block).not.toContain('style=')
    }
  }
})

it('reads a block of alignment marks and spaces as the cell prefix', () => {
  for (const mark of MARKS) {
    for (const gap of ['', ' ', '  ']) expect(render(`|{${mark}${gap}}|`), mark + gap).toMatch(/<td style="[^"]+"><\/td>/)
  }
})
