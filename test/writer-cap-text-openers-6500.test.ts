// carve-js#6500: text openers left open across nodes take a backslash where an opener of the tree would be read at the
// C2-I-118 cap, most recent first (C2-W-088 depth-cap rescue).
import { describe, expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/index.ts'
import { parse } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { writtenAs } from './support/written-as.ts'

const r = (): Node => ({ type: 'text', value: 'r' }) as Node

const NODES: Record<string, () => Node> = {
  span: () => ({ type: 'span', children: [r()] }) as Node,
  link: () => ({ type: 'link', href: 'u', children: [r()] }) as Node,
  underline: () => ({ type: 'underline', children: [r()] }) as Node,
  strong: () => ({ type: 'strong', children: [r()] }) as Node,
  image: () => ({ type: 'image', src: 'i', alt: 'r' }) as Node,
}

function tree(n: number, text: string, node: () => Node = NODES.span!): DocumentNode {
  const children: Node[] = []
  for (let at = 0; at < n; at++) children.push(node(), { type: 'text', value: text } as Node)
  return { type: 'document', children: [{ type: 'paragraph', children } as Node] } as DocumentNode
}

function written(document: DocumentNode): { source: string, parses: number, losses: number } {
  const { output, stats } = writeTreeWithStats(document, undefined)
  return { source: output.source, parses: stats.parses, losses: output.diagnostics.length }
}

describe('C2-W-088, C2-I-118: text openers open across nodes below an opener of the tree (carve-js#6500)', () => {
  it('writes the 0.2.0 bytes for 201 spans', () => {
    expect(written(tree(201, '{=x} ')).source).toEqual(writtenAs(`${'[r]{}{=x} '.repeat(199)}[r]{}\\{=x} [r]{}{=x}\n`))
  })

  it('escapes the 200th to the 255th opener for 256 spans', () => {
    expect(written(tree(256, '{=x} ')).source).toEqual(writtenAs(`${'[r]{}{=x} '.repeat(199)}${'[r]{}\\{=x} '.repeat(56)}[r]{}{=x}\n`))
  })

  it.each([['{*x} '], ['{/x} '], ['{_x} '], ['{+x} '], ['*x '], ['/x '], ['{=x}{_y} '], ['*a {=b} ']])(
    '%j behind each of 256 spans reads back', (text) => {
      const result = written(tree(256, text))
      expect(result.losses).toBe(0)
      const read = parse(result.source).children[0]
      expect(read?.type === 'paragraph' && read.children.filter((node) => node.type === 'span').length).toBe(256)
    })

  it.each(Object.keys(NODES))('a %s at the cap keeps its node', (name) => {
    const result = written(tree(201, '{=x} ', NODES[name]))
    expect(result.losses).toBe(0)
    const read = parse(result.source).children[0]
    expect(read?.type === 'paragraph' && read.children.filter((node) => node.type === name).length).toBe(201)
  })

  it('takes as many parses for 4096 spans as for 1024', () => {
    expect(written(tree(4096, '{=x} ')).parses).toBe(written(tree(1024, '{=x} ')).parses)
  })
})
