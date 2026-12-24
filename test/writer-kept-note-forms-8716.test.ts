// C2-W-088, C2-W-125 case eight, C2-I-089: a text `^[` that keeps the caret pair of a collapsed reference ordinary stays bare,
// also where another text note behind the last reference takes the backslash.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const reference = (value: string): Inline => ({ type: 'link', key: value, namespace: 'link', refForm: 'collapsed', children: [text(value)] })
const link = (value: string): Inline => ({ type: 'link', href: 'u', children: [text(value)] })
const COPY = [text('^[[^'), reference('^[]'), text('^[]'), link('^a'), text('^[a]')]

function paragraph(...children: Inline[]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
}

function strip(document: DocumentNode): unknown {
  return JSON.parse(JSON.stringify(document.children, (key, value: unknown) => key === 'pos' ? undefined : value))
}

describe('a text note behind the last caret pair (carve#8716)', () => {
  const alone = '^[[^[^[]][]^\\[\\][\\^a](u)^\\[a\\]'
  const before = '^[[^[^[]][]^[\\][\\^a](u)^[a\\]'

  it('takes the backslash with the kind of its bracket', () => {
    const tree = paragraph(...COPY)
    const { source, diagnostics } = writeWithDiagnostics(tree)
    expect([source, diagnostics]).toEqual([`${alone}\n`, []])
    expect(strip(parse(source))).toEqual(tree.children)
    expect(formatWithDiagnostics(source).source).toBe(source)
  })

  it('gives its kind to every opener of a run in the leaf', () => {
    const tree = paragraph(text('^[a] [x] '), reference('^[b]'), text('[^[a]'))
    const { source, diagnostics } = writeWithDiagnostics(tree)
    expect([source, diagnostics]).toEqual(['^[a\\] \\[x\\] [^[b]][]\\[^\\[a\\]\n', []])
    expect(strip(parse(source))).toEqual(tree.children)
  })

  it('leaves the other paragraphs of the group as they are', () => {
    const source = '::: foo\n^[ [^][]^[\n\n^[a\\] [^[b]][]^\\[x\\]\n:::\n'
    expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
  })

  // C2-I-118: from 67 copies on, the openers that would stay bare pass the 200 open entries, so each copy keeps only its own.
  it.each([[2, true], [66, true], [67, false], [70, false], [85, false]])('reads back in %i copies', (copies, below) => {
    const written = writeWithDiagnostics(parse(`${alone.repeat(copies)}\n`))
    expect(written).toEqual({ source: `${(below ? before : alone).repeat(copies - 1)}${alone}\n`, diagnostics: [] })
    expect(formatWithDiagnostics(written.source).source).toBe(written.source)
  })
})
