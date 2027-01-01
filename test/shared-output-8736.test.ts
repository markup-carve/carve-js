import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff } from '../src/index.ts'

describe('the caption of a table in the change view', () => {
  const diff = (old: string, next: string): string => renderDiff(parse(old), parse(next), { rawHtml: true })

  it('ends at its own end tag, not at one of raw HTML in it', () => {
    const html = diff('| a |\n^ y', '| a |\n^ x `</caption>`{=html} w')
    expect(html.match(/w/gu)).toHaveLength(1)
    expect(html).toContain('<td>a</td>')
  })

  it('ends there with a table head and with a column group behind it', () => {
    for (const table of ['|= h |\n| a |', '{widths="20,80"}\n| a | b |', '{header-rows=1}\n| a |']) {
      expect(diff(`${table}\n^ y`, `${table}\n^ x \`</caption>\`{=html} w`).match(/ w/gu)).toHaveLength(1)
    }
  })
})

describe('a heading in a note that the profile leaves out', () => {
  it('is no target of a reference', () => {
    expect(render(parse('q[^f] [a][h]\n\n[^f]: = h'), { profile: 'comment' })).toBe('<p>q[^f] [a][h]</p>')
  })

  it('stays a target where a definition names its id', () => {
    expect(render(parse('q[^f] [a][h]\n\n[^f]: = h\n\n[h]: #h'), { profile: 'comment' })).toContain('<a href="#h"')
  })
})
