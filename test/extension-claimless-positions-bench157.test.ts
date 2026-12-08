// carve-bench#157: a parse with extensions builds positions only for a tree that holds a claimable node.
import { expect, it } from 'vitest'
import { parse, render, type BlockExtensionNode, type DocumentNode, type Node } from '../src/index.ts'
import { forEachSlot } from '../src/ast.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'

function positioned(document: DocumentNode): Node[] {
  const found: Node[] = []
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.pos !== undefined || 'segments' in node) found.push(node)
    forEachSlot(node, (children) => { pending.push(...children) })
  }
  return found
}

function claimed(nodes: readonly Node[]): BlockExtensionNode | undefined {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'block_extension') return node
    forEachSlot(node, (children) => { pending.push(...children) })
  }
  return undefined
}

const table = '|= a |= b |\n| *x* | `y` |\n| 1 | 2 |\n'

it('reads a document with no claimable node as the core parse does', () => {
  const tree = parse(table, { extensions: [detailsExtension], positions: false })
  expect(tree).toEqual(parse(table, { positions: false }))
  expect(positioned(tree)).toEqual([])
  expect(render(table, { extensions: [detailsExtension] })).toBe(render(table))
})

it('spells a nested claim from its authored source and drops every position', () => {
  const source = `${table}\n> - item\n>\n>   ::: details\n>   a \\*b\\* [c]{.d}\n>   :::\n`
  const bare = parse(source, { extensions: [detailsExtension], positions: false })
  const kept = parse(source, { extensions: [detailsExtension] })
  expect(claimed(bare.children)?.source).toBeDefined()
  expect(claimed(bare.children)?.source).toEqual(claimed(kept.children)?.source)
  expect(positioned(bare)).toEqual([])
})
