import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

// Matching labels are carve-js 0.1.17 `carve migrate --from markdown`; GFM links references case-insensitively.
const cases: [string, string][] = [
  ['Text[^Note].\n\n[^Note]: Body.\n', 'Text[^Note].\n\n[^Note]: Body.\n'],
  ['Text[^NOTE] and [^note].\n\n[^Note]: Body.\n', 'Text[^Note] and [^Note].\n\n[^Note]: Body.\n'],
  ['Text[^Ärger] [^ärger].\n\n[^ÄRGER]: Body.\n', 'Text[^ÄRGER] [^ÄRGER].\n\n[^ÄRGER]: Body.\n'],
  ['Text[^ẞ] [^ss].\n\n[^ß]: Body.\n', 'Text[^ß] [^ß].\n\n[^ß]: Body.\n'],
  ['Text[^MiXeD-Ab].\n\n[^mixed-ab]: Body.\n', 'Text[^mixed-ab].\n\n[^mixed-ab]: Body.\n'],
  ['- a[^X]\n\n> b[^x]\n\n[^X]: Body[^Y].\n\n[^Y]: Two.\n', '- a[^X]\n\n> b[^X]\n\n[^X]: Body[^Y].\n\n[^Y]: Two.\n'],
  ['A[^Note].\n\n[^Note]: First.\n\n[^NOTE]: Second.\n', 'A[^Note].\n\n[^Note]: First.\n'],
  ['Only.\n\n[^Unused]: Body.\n', 'Only.\n\n[^Unused]: Body.\n'],
]

describe('carve#7172: GFM import keeps a footnote label as its definition writes it', () => {
  it.each(cases)('imports %j', (input, expected) => {
    expect(fromGfm(input)).toBe(expected)
  })

  it('keeps every reference linked', () => {
    expect(render(fromGfm('Text[^NOTE] and [^note].\n\n[^Note]: Body.\n')).match(/role="doc-noteref"/gu)).toHaveLength(2)
  })
})
