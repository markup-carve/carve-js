// carve-js#6491, C2-W-010: the line index the C2-W-125 row-one trial reads instead of filtering the whole parse.
import { describe, expect, it } from 'vitest'
import type { Node } from '../src/ast.ts'
import { ParsedLines } from '../src/write-parsed-lines.ts'

function at(type: string, startLine: number, endLine = startLine): Node {
  const pos = { startLine, endLine, startColumn: 1, endColumn: 1, startOffset: 0, endOffset: 0 }
  return (type === 'text' ? { type, value: 'x', pos } : type === 'soft_break' ? { type, pos } : { type, children: [], pos }) as Node
}

function filtered(nodes: readonly Node[], start: number, end: number, breaks: boolean): boolean {
  return nodes.every((node) => node.pos !== undefined && (node.pos.startLine > end || node.pos.endLine < start) ||
    node.type === 'text' || breaks && node.type === 'soft_break')
}

describe('ParsedLines', () => {
  const nodes = [at('text', 1), at('strong', 1, 2), at('soft_break', 2), at('text', 3), at('soft_break', 3),
    at('text', 4), at('emphasis', 5), at('text', 5)]

  it('answers every line range as the filter over the parse does', () => {
    const lines = new ParsedLines(nodes)
    for (let start = 0; start <= 6; start++) {
      for (let end = start; end <= 6; end++) {
        for (const breaks of [false, true]) expect(lines.onlyText(start, end, breaks)).toBe(filtered(nodes, start, end, breaks))
      }
    }
  })

  it('counts a node without a position on every range', () => {
    const lines = new ParsedLines([at('text', 1), { type: 'strong', children: [] } as Node])
    expect(lines.onlyText(1, 1, true)).toBe(false)
  })

  it('falls back to the filter when the lines do not grow with the list', () => {
    const unordered = [at('text', 3), at('strong', 1), at('text', 2)]
    const lines = new ParsedLines(unordered)
    for (let line = 0; line <= 4; line++) expect(lines.onlyText(line, line, false)).toBe(filtered(unordered, line, line, false))
  })
})
