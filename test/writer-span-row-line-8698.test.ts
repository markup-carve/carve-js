// carve#8698: a line in a span of a heading or a term is read behind a line of content, so the row takes the backslash.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

function span(...lines: string[]): Inline {
  const children: Inline[] = []
  for (const [at, line] of lines.entries()) {
    if (at > 0) children.push({ type: 'soft_break' })
    children.push({ type: 'text', value: line })
  }
  return { type: 'span', attrs: { classes: ['k'] }, children }
}

const doc = (children: unknown[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children } as DocumentNode)
const term = (inline: Inline): DocumentNode => doc([{ type: 'definition_list', children: [{ type: 'definition_term', children: [inline] }] }])

describe('carve#8698: a table row behind a block marker in a span', () => {
  it.each([
    ['# h', 'a heading marker'],
    ['- r', 'a list marker'],
  ])('C2-W-088, C2-W-092: escapes the row, not the line %s (%s), in a heading', (marker) => {
    const document = doc([{ type: 'heading', level: 2, children: [span('a', marker, '| x |', 'b')] }])
    const written = writeWithDiagnostics(document)
    expect(written.source).toEqual(writtenAs(`== [a\n   ${marker}\n   \\| x |\n   b]{.k}\n`))
    expect(written.diagnostics).toEqual([])
  })

  it('C2-W-088: escapes the row behind a list marker in a term', () => {
    const written = writeWithDiagnostics(term(span('a', '- r', '| x |', 'b')))
    expect(written.source).toEqual(writtenAs(':: [a\n   - r\n   \\| x |\n   b]{.k}\n'))
    expect(written.diagnostics).toEqual([])
  })
})
