// C2-A-158: in a joined cell a term, and the text beside it, keeps the place it has in its own fragment.
import { expect, it } from 'vitest'
import { type Node, parse } from '../src/index.ts'

const DEFINITIONS = '*[A]: o\n*[BB]: p\n\n'

/** Each term and text of `table` with the source its position covers, or null without a position. */
function placed(table: string): [string, string | null][] {
  const source = Buffer.from(DEFINITIONS + table)
  const out: [string, string | null][] = []
  const visit = (node: Node): void => {
    if (node.type === 'text' || node.type === 'abbreviation') {
      const { pos } = node
      const covered = pos === undefined ? null : source.subarray(pos.startOffset, pos.endOffset).toString()
      out.push([node.type === 'text' ? node.value : node.key, covered])
    }
    if ('children' in node) for (const child of node.children) visit(child)
  }
  for (const node of parse(DEFINITIONS + table).children) if (node.type === 'table') visit(node)
  return out
}

it.each<[string, string, [string, string | null][]]>([
  ['at the end of the first fragment', '|A|\n+ a |\n', [['A', 'A'], [' a', null]]],
  ['at the start of the next one', '| a |\n+ A |\n', [['a ', null], ['A', 'A']]],
  ['on both sides', '| A |\n+ BB |\n', [['A', 'A'], [' ', null], ['BB', 'BB']]],
  ['inside a fragment, with the text beside it', '| é A |\n+ y A z |\n', [['é ', 'é '], ['A', 'A'], [' y ', null], ['A', 'A'], [' z', ' z']]],
  ['behind an escape', '| \\* A |\n+ c |\n', [['* ', '\\* '], ['A', 'A'], [' c', null]]],
  ['in markup', '| *A* |\n+ A |\n', [['A', 'A'], [' ', null], ['A', 'A']]],
  ['over three rows', '| A |\n+ x |\n+ A |\n', [['A', 'A'], [' x ', null], ['A', 'A']]],
  ['behind a hard break', '| A\\ |\n+ A b |\n', [['A', 'A'], ['A', 'A'], [' b', ' b']]],
  ['over two columns', '| A | < |\n+ b | BB |\n', [['A', 'A'], [' b ', null], ['BB', 'BB']]],
])('places a term %s', (_, table, expected) => {
  expect(placed(table)).toEqual(expected)
})
