// The package runs in browsers and editors too, whose engines can be older than the Node of `engines`.
import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { toMarkdown } from '../src/export/index.ts'
import { format, parse, parseWithLayout, render, renderDiff } from '../src/index.ts'

const LATER: [object, string[]][] = [
  [Array.prototype, ['findLast', 'findLastIndex', 'toReversed', 'toSorted', 'toSpliced', 'with']],
  [Uint8Array.prototype, ['findLast', 'findLastIndex', 'toReversed', 'toSorted', 'with']],
  [String.prototype, ['isWellFormed', 'toWellFormed']],
  [Object, ['groupBy']], [Map, ['groupBy']],
  [Set.prototype, ['difference', 'intersection', 'isDisjointFrom', 'isSubsetOf', 'isSupersetOf', 'symmetricDifference', 'union']],
]

/** Runs `run` on a host without the methods that ES2023 and later editions added. */
function onOlderHost<T>(run: () => T): T {
  const removed: [object, string, PropertyDescriptor][] = []
  for (const [holder, names] of LATER) {
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(holder, name)
      if (own === undefined) continue
      removed.push([holder, name, own])
      Reflect.deleteProperty(holder, name)
    }
  }
  try { return run() } finally { for (const [holder, name, own] of removed) Object.defineProperty(holder, name, own) }
}

const SOURCE = '# Head\n\nA *b* \ud800 [c](/u)[^n]\n\n| a | b |\n| `x|` | ^ |\n\n- one\n- two\n\n{{ part }}\n\n[^n]: note\n'

const calls = (): unknown[] => {
  const options = { includes: { resolver: ({ path }: { path: string }) => ({ id: path, text: 'part \u{1f600}\n' }) } }
  const tree = parse(SOURCE, options)
  return [render(SOURCE, options), render(tree), format(SOURCE), parseWithLayout(SOURCE).layout, toMarkdown(tree),
    renderDiff(parse('a\n'), tree), importDocument('<table><tr><td>a|<code>`|</code></table>', { from: 'html' }),
    parse('{{ part }}\n', { includes: { resolver: () => ({ id: 'p', text: 'a\udc00' }) } })]
}

it('needs no method later than ES2022', () => {
  expect(onOlderHost(calls)).toEqual(calls())
})
