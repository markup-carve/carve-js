// carve#8850
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse, renderWithDiagnostics } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

const TAIL = '\n[ref]: /r\n\n[^n]: note\n'
const { extensions, renderers } = listTable()

const table = (caption: string): string => `::: list-table${caption}\n- - [a][ref]\n  - b\n:::\n`

describe.each(['comment', 'minimal'] as const)('the caption of a claimed list table under the profile %s', (profile) => {
  it.each([
    ['text and a label', table(' "C" [Set]'), 'C - - a - b'],
    ['a link', table(' "C [c][ref]" [Set]'), 'C c - - a - b'],
    ['an image', table(' "C ![alt][ref]"'), 'C [img: alt] - - a - b'],
    ['a note', table(' "C[^n]"'), 'C - - a - b'],
    ['a cross-reference', `${table(' "C </#H>"')}\n= H\n`, 'C H - - a - b\n\n# H'],
    ['a reference without a target', table(' "C [x][no]"'), 'C x - - a - b'],
    ['no caption', table(''), '- - a - b'],
    ['a table in a list', `- x\n\n${table(' "C [c][ref]"').replace(/^/gmu, '  ')}\n`, '- x\n\n  C c - - a - b'],
    ['a table in a degraded block', `:::: note "N"\n${table(' "C [c][ref]"')}::::\n`, 'N C c - - a - b'],
  ])('writes %s as without the extension', (_, block, plain) => {
    const source = block + TAIL
    const claimed = parse(source, { extensions })
    const core = parse(source)
    expect(toPlainText(claimed, { profile }).output).toBe(`${plain}\n`)
    for (const write of [toPlainText, toAnsi, toMarkdown]) {
      expect(write(claimed, { profile }).output).toBe(write(core, { profile }).output)
    }
    const html = renderWithDiagnostics(source, { profile }).html
    expect(renderWithDiagnostics(source, { profile, extensions }).html).toBe(html)
    expect(renderWithDiagnostics(source, { profile, extensions, renderers }).html).toBe(html)
  })

  it('reports the block once', () => {
    const { diagnostics } = toPlainText(parse(table(' "C [c](/u) ![i](/i)"'), { extensions }), { profile })
    expect(diagnostics.map(({ message }) => message))
      .toEqual([`Degraded a construct the profile "${profile}" does not allow: block_extension.`])
  })
})
