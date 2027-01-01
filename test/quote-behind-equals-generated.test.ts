// markup-carve/carve#8989, C2-I-104: quotes behind `=` and `:` in generated documents. Every reader and writer of the rule agrees.
import { describe, expect, it } from 'vitest'
import { format, parse, render, smartTypographyTree, writeWithDiagnostics, type DocumentNode } from '../public/index.ts'

const PIECES = ['"', "'", '="', ':"', "='", ":'", '=', ':', 'a', 'b9', '9', ' ', '.', ',', ';', '!', '?', ')', '(', ']', '[', './x', '.crv',
  '\\"', '\\=', '\\.', '\\ ', '{%n%}', '`c`', '*', '/', '*b*', '[t](/u)', '--', '...', '\n', '\\\n', '“', '‘', '\u00a0', 'é', '{=', '=}', '{+', '+}']

/** A linear congruential generator, so that a failure names a document that comes again. */
function documents(count: number): string[] {
  let seed = 8989
  const next = (limit: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return (seed >>> 8) % limit
  }
  return Array.from({ length: count }, () => {
    const pieces = Array.from({ length: 3 + next(10) }, () => PIECES[next(PIECES.length)]!)
    pieces.splice(next(pieces.length), 0, PIECES[2 + next(4)]!)
    return `${pieces.join('')}\n`
  })
}

/** The tree with every straight quote node typed as text again. */
function typed(tree: DocumentNode): DocumentNode {
  return JSON.parse(JSON.stringify(tree), (key, value: unknown) => {
    if (key === 'pos') return undefined
    const node = value as { type?: string, source?: string } | null
    return node?.type === 'smart_punctuation' && (node.source === '"' || node.source === "'")
      ? { type: 'text', value: node.source } : value
  }) as DocumentNode
}

describe('5,000 documents with quotes behind an equals sign and a colon', () => {
  const sources = documents(5000)

  it('keep their HTML through format, and through write of the parsed tree', () => {
    for (const source of sources) {
      const tree = parse(source)
      const html = render(source)
      expect([source, render(tree)]).toEqual([source, html])
      expect([source, render(format(source))]).toEqual([source, html])
      const written = writeWithDiagnostics(tree)
      expect([source, written.diagnostics, render(written.source)]).toEqual([source, [], html])
    }
  }, 60_000)

  it('read the same where smartTypographyTree reads the quotes', () => {
    // An escaped quote or ellipsis is text in the tree, which the function reads as typography.
    for (const source of sources.filter((text) => !/\\["'.]/u.test(text))) {
      const tree = parse(source)
      expect([source, render(smartTypographyTree(typed(tree)))]).toEqual([source, render(tree)])
    }
  }, 60_000)
})
