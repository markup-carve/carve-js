import { expect, it } from 'vitest'
import { nodeAt, type Node, type TextNode } from '../src/ast.ts'
import type { Diagnostic } from '../src/diagnostics.ts'
import { blockTicks, literalTickLosses, literalTicks } from '../src/write-literal-ticks.ts'
import { parse } from '../public/index.ts'

const LIST = '/children/0/children'

function leaf(source: string): Map<string, { texts: TextNode[], children: Node[] }> {
  const paragraph = nodeAt(parse(source), '/children/0')
  if (paragraph?.type !== 'paragraph') throw new Error(source)
  const nodes = paragraph.children.flatMap((node): Node[] => node.type === 'strong' ? node.children : [node])
  return new Map([[LIST, { texts: nodes.filter((node) => node.type === 'text'), children: paragraph.children }]])
}

it('C2-W-011: a text that reads with another backslash is reported at its value', () => {
  const source = 'a *b {k="`"}* c\n'
  const own = leaf(source)
  const places = literalTicks(own, [LIST], leaf('a *b {k="\\`"}* c\n'))
  expect(places).toEqual(new Map([[LIST, new Set([8])]]))
  expect(literalTickLosses(parse(source), own, places, [])).toMatchObject([
    { code: 'field-unspellable', path: `${LIST}/1/children/0/value`, range: { startOffset: 3, endOffset: 12 } },
  ])
  const known: Diagnostic = { code: 'structure-unspellable', severity: 'warning', channel: 'render-loss', message: '', path: `${LIST}/1` }
  expect(literalTickLosses(parse(source), own, places, [known])).toEqual([])
  expect(literalTicks(own, [LIST], leaf('a *b {k="\\`"}* d\n'))).toEqual(new Map())
})

it('C2-I-034: only the backticks of a valid attribute block are found', () => {
  expect(blockTicks('` {k="`"} {k "`" {a} {#i t="``"}')).toEqual(new Set([6, 28, 29]))
})
