// carve#7899: a repeated round of the C2-W-088 kind rescue repairs every place its failed parse asks for at once.
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

const LINE = '{*a \\</\\#x\\*}> b*}'

function strongs(n: number, between: Node): DocumentNode {
  const children: Node[] = []
  for (let k = 0; k < n; k++) {
    if (k > 0) children.push(structuredClone(between))
    children.push({ type: 'strong', children: [{ type: 'text', value: 'a </#x*}> b' }] } as Node)
  }
  return { type: 'document', children: [{ type: 'paragraph', children } as Node] } as DocumentNode
}

function written(n: number, between: Node): { source: string, parses: number, losses: number } {
  const { output, stats } = writeTreeWithStats(strongs(n, between), undefined)
  return { source: output.source, parses: stats.parses, losses: output.diagnostics.length }
}

describe('C2-W-088: the repeated rounds of the kind rescue do not grow with the lines (carve#7899)', () => {
  it('repairs every line of a paragraph in one round', () => {
    const few = written(5, { type: 'soft_break' } as Node)
    const many = written(200, { type: 'soft_break' } as Node)
    expect(few.source).toEqual(writtenAs(`${Array(5).fill(LINE).join('\n')}\n`))
    expect(many.source).toEqual(writtenAs(`${Array(200).fill(LINE).join('\n')}\n`))
    expect([few.losses, many.losses]).toEqual([0, 0])
    expect(many.parses).toBe(few.parses)
  })

  it('goes on behind each strong that ends early on one line', () => {
    const few = written(4, { type: 'text', value: ' ' } as Node)
    const many = written(200, { type: 'text', value: ' ' } as Node)
    expect(few.source).toEqual(writtenAs(`${Array(4).fill(LINE).join(' ')}\n`))
    expect(many.source).toEqual(writtenAs(`${Array(200).fill(LINE).join(' ')}\n`))
    expect([few.losses, many.losses]).toEqual([0, 0])
    expect(many.parses).toBe(few.parses)
  })
})
