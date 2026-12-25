// carve#8031: a closer chain reaches later direct text children of the node that closed early.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

function chain(n: number, innerType: 'superscript' | 'emphasis' = 'superscript', text = '^}'): DocumentNode {
  const inner = { type: 'superscript', children: [{ type: 'text', value: '^}' }] }
  const children: Node[] = [inner as Node, { type: 'text', value: '^}' } as Node]
  for (let at = 0; at < n; at++) {
    children.push({ type: innerType, children: [{ type: 'text', value: 'x' }] } as Node)
    children.push({ type: 'text', value: text } as Node)
  }
  const outer = { type: 'superscript', children }
  return { type: 'document', children: [{ type: 'paragraph', children: [outer] } as Node] } as DocumentNode
}

describe('C2-W-088: a closer chain across text children (carve#8031)', () => {
  it.each(['superscript', 'emphasis'] as const)('escapes the later texts across %s children in one round', (kind) => {
    const few = writeTreeWithStats(chain(8, kind), undefined)
    const many = writeTreeWithStats(chain(256, kind), undefined)
    expect(few.output.diagnostics).toEqual([])
    expect(many.output.diagnostics).toEqual([])
    expect(many.stats.parses).toBe(few.stats.parses)
    expect(many.output.source.match(/\\\^\\\}/g)).toHaveLength(258)
    if (kind === 'superscript') {
      expect(few.output.source).toEqual(writtenAs(`{^{^\\^}^}\\^}${'{^x^}\\^}'.repeat(8)}^}\n`))
      expect(many.output.source).toEqual(writtenAs(`{^{^\\^}^}\\^}${'{^x^}\\^}'.repeat(256)}^}\n`))
    }
  })

  it('continues past glued brace pairs that open nothing in later text children', () => {
    const few = writeTreeWithStats(chain(8, 'superscript', '{^^}^}'), undefined)
    const many = writeTreeWithStats(chain(64, 'superscript', '{^^}^}'), undefined)
    expect(few.output.source).toEqual(writtenAs(`{^{^\\^}^}\\^}${'{^x^}{^^}\\^}'.repeat(8)}^}\n`))
    expect(many.output.source).toEqual(writtenAs(`{^{^\\^}^}\\^}${'{^x^}{^^}\\^}'.repeat(64)}^}\n`))
    expect([few.output.diagnostics, many.output.diagnostics]).toEqual([[], []])
    expect(many.stats.parses).toBe(few.stats.parses)
  })
})
