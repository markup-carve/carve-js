// carve#8014: a repeated kind rescue round escapes every later braced closer of the same mark in one text node.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import type { DocumentNode, Node } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

function chain(n: number, unit = '^}'): DocumentNode {
  const inner = { type: 'superscript', children: [{ type: 'text', value: '^}' }] }
  const outer = { type: 'superscript', children: [inner, { type: 'text', value: unit.repeat(n) }] }
  return { type: 'document', children: [{ type: 'paragraph', children: [outer] } as Node] } as DocumentNode
}

function written(n: number, unit?: string): { source: string, parses: number, losses: number } {
  const { output, stats } = writeTreeWithStats(chain(n, unit), undefined)
  return { source: output.source, parses: stats.parses, losses: output.diagnostics.length }
}

describe('C2-W-088: a chain of braced closers in one text node takes one round (carve#8014)', () => {
  it('escapes every closer of the chain', () => {
    expect(written(6).source).toEqual(writtenAs(`{^{^\\^}^}${'\\^}'.repeat(6)}^}\n`))
  })

  it('takes as many parses for 1024 closers as for 6', () => {
    const few = written(6)
    const many = written(1024)
    expect(many.source).toEqual(writtenAs(`{^{^\\^}^}${'\\^}'.repeat(1024)}^}\n`))
    expect([few.losses, many.losses]).toEqual([0, 0])
    expect(many.parses).toBe(few.parses)
  })

  it('goes on past a `{^` the candidate escapes, which opens nothing', () => {
    const few = written(4, '^}{^x^}')
    const many = written(64, '^}{^x^}')
    expect(few.source).toEqual(writtenAs(`{^{^\\^}^}${'\\^}\\{^x\\^}'.repeat(4)}^}\n`))
    expect([few.losses, many.losses]).toEqual([0, 0])
    expect(many.parses).toBe(few.parses)
  })

  it('places no escape an intermediate round asked for and the candidate does not need', () => {
    const { source } = importDocument('- ,^{^^}w^}w^}^}\\^}^}w^}{^w^\\{^\n', { from: 'djot' })
    expect(source).toEqual(writtenAs('- ,{^{^\\^}w^}w\\^}\\^}\\^}\\^}w\\^}\\{^w^}\\{^\n'))
  })
})
