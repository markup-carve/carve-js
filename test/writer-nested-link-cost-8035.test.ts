import { describe, expect, it } from 'vitest'
import { parse, writeWithDiagnostics, type DocumentNode, type Inline } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const source = (k: number): string => `${'['.repeat(100)}${'\\['.repeat(k)}a${'](u)'.repeat(100 + k)}\n`

function supplied(depth: number): DocumentNode {
  let children: Inline[] = [{ type: 'text', value: 'a' }]
  for (let at = 0; at < depth; at++) children = [{ type: 'link', href: 'u', children }]
  return { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '['.repeat(100) }, ...children] },
  ] }
}

describe('C2-W-010: nested link labels are written without flattening each inner spelling (carve#8035)', () => {
  it.each([1, 8, 80, 180, 1000])('keeps the ticket source and diagnostics at k=%i', (k) => {
    const text = source(k)
    const { output, stats } = writeTreeWithStats(parse(text), undefined)
    expect(output.source).toBe(text)
    expect(output.diagnostics).toEqual([])
    expect(stats.parses).toBeLessThanOrEqual(2)
  })

  it('keeps the nested supplied-tree spelling through the Stage B pass', () => {
    const small = writeWithDiagnostics(supplied(8))
    expect(small.source).toBe(`${'['.repeat(108)}a${'](u)'.repeat(8)}\n`)
    expect(small.diagnostics).toEqual([])

    const deep = writeWithDiagnostics(supplied(180))
    expect(deep.source.match(/\\\[/gu)).toHaveLength(81)
    expect(deep.source.endsWith(`${'](u)'.repeat(180)}\n`)).toBe(true)
    expect(deep.diagnostics).toEqual([])
  })
})
