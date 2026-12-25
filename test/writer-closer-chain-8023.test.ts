// carve#8023: a `{m` that opens nothing in the failed parse does not end the C2-W-088 closer chain.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

function chain(text: string): DocumentNode {
  const inner = { type: 'superscript', children: [{ type: 'text', value: '^}' }] }
  const outer = { type: 'superscript', children: [inner, { type: 'text', value: text }] }
  return { type: 'document', children: [{ type: 'paragraph', children: [outer] } as Node] } as DocumentNode
}

function written(text: string): { source: string, parses: number, losses: number } {
  const { output, stats } = writeTreeWithStats(chain(text), undefined)
  return { source: output.source, parses: stats.parses, losses: output.diagnostics.length }
}

describe('C2-W-088: the closer chain goes on past a `{m` that opens nothing (carve#8023)', () => {
  it.each([
    ['a glued `{^^}`', '^}x{^^}', '\\^}x{^^}'],
    ['an escaped `{^`', '^}{^x^}', '\\^}\\{^x\\^}'],
    ['a glued `{_ _}` emphasis pair', '^}x{__}', '\\^}x{__}'],
  ])('%s: the bytes keep their pattern and the parses do not grow from 8 to 1024', (_name, unit, spelled) => {
    const few = written(unit.repeat(8))
    const many = written(unit.repeat(1024))
    expect(few.source).toEqual(writtenAs(`{^{^\\^}^}${spelled.repeat(8)}^}\n`))
    expect(many.source).toEqual(writtenAs(`{^{^\\^}^}${spelled.repeat(1024)}^}\n`))
    expect([few.losses, many.losses]).toEqual([0, 0])
    expect(many.parses).toBe(few.parses)
  })

  it('keeps the bytes of a chain that reaches a `{^` the parse pairs', () => {
    expect(written('^}^}{^a^}^}').source).toEqual(writtenAs('{^{^\\^}^}\\^}\\^}\\{^a\\^}\\^}^}\n'))
  })
})
