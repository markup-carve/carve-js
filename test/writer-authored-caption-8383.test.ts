import { describe, expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, parseWithLayout, treesEqual, write } from '../public/index.ts'
import { mermaid } from '../public/extensions.ts'

describe('C2-W-088: caption paragraphs use the authored fallback (carve#8383)', () => {
  it.each([
    '| a |\n^ \\---->\n',
    '![x](i)\n^ \\====>\n',
    '> q\n^ \\---->\n',
    '```\nx\n```\n^ \\====>\n',
    '::: figure\n![x](i)\n:::\n^ \\---->\n',
    '- ![x](i)\n  ^ start\n    \\====>\n',
    '| \\----> |\n^ \\====>\n',
  ])('keeps the caption of %j with and without normalization', source => {
    const { tree, layout } = parseWithLayout(source)
    for (const normalize of [false, true]) {
      const result = formatWithDiagnostics(source, { normalize })
      expect(result.diagnostics).toEqual([])
      expect(result.source).toBe(source)
      expect(treesEqual(parse(result.source), tree)).toBe(true)
      expect(format(result.source, { normalize })).toBe(result.source)
    }
    expect(write(tree, { layout })).toBe(source)
  })

  it('keeps the host canonical when only the caption needs its source', () => {
    expect(format('|a|\n^    \\---->\n')).toBe('| a |\n^ \\---->\n')
  })

  it('uses the caption of a fence claimed by an extension', () => {
    const { extensions } = mermaid()
    const source = '```mermaid\nx\n```\n^ \\---->\n'
    expect(format(source, { extensions })).toBe(source)
  })
})
