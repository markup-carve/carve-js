// carve#8736: a loss is named at the node that did not read back, also beside another loss (C2-W-117, C2-W-124).
import { describe, expect, it } from 'vitest'
import type { DocumentNode, FootnoteNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../public/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const note = (...children: Inline[]): Inline => ({ type: 'inline_footnote', children })
const CAPS: Inline = { type: 'small_caps', children: [text('c')] }
const LOST = 'structure-unspellable /children/0/children/'

function written(children: Inline[], ...behind: FootnoteNode[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0',
    children: [{ type: 'paragraph', children }, ...behind] } as DocumentNode)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a note in an inline note (C2-I-089)', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['alone', [note(note(text('x')))], '^[^[x]]\n', ['0/children/0']],
    ['behind small caps', [CAPS, note(note(text('x')))], 'c^[^[x]]\n', ['0', '1/children/0']],
    ['in front of small caps', [note(note(text('x'))), CAPS], '^[^[x]]c\n', ['0/children/0', '1']],
    ['in front of small caps with a code span', [note(note(text(' ')), { type: 'small_caps', children: [{ type: 'code', value: 'q' }] })],
      '^[^[ ]`q`]\n', ['0/children/0', '0/children/1']],
    ['behind a ruby, in a mark', [{ type: 'ruby', pairs: [{ type: 'ruby_pair', base: [text('c')], annotation: [text('r')] }] },
      note({ type: 'strong', children: [note(text('x'))] })], 'c(r)^[*^[x]*]\n', ['0', '1/children/0/children/0']],
  ])('is reported %s', (_, children, source, lost) => {
    expect(written(children)).toEqual([source, lost.map((at) => `${LOST}${at}`)])
  })

  it('is reported as a reference too', () => {
    const body: FootnoteNode = { type: 'footnote', key: '1', namespace: 'footnote',
      children: [{ type: 'paragraph', children: [text('d')] }] }
    expect(written([CAPS, note({ type: 'footnote_ref', key: '1', namespace: 'footnote' })], body))
      .toEqual(['c^[[^1]]\n\n[^1]: d\n', [`${LOST}0`, `${LOST}1/children/0`]])
  })
})
