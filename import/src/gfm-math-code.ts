import { forEachSlot, isInlineParent, type InlineParent, type Node } from '../../src/ast.ts'
import { braceBlock } from '../../src/write-attributes.ts'

/** carve-js#5935, carve#8604: code glued to math or raw HTML joins its run, so the import keeps 0.1's braced comment between them. */
export function separateMathFromCode(nodes: readonly Node[], hasCode: boolean): void {
  if (!hasCode) return
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (isInlineParent(node)) separateChildren(node)
    forEachSlot(node, children => {
      for (const child of children) pending.push(child)
    })
  }
}

/** Two code spans stay together, as C2-W-112 rules; written attributes already part two runs. */
function runsJoin(before: Node | undefined, node: Node): boolean {
  if (before === undefined || before.type !== 'code' && before.type !== 'math') return false
  if (node.type !== 'raw_inline' && (node.type !== 'code' || before.type !== 'math')) return false
  return braceBlock(before) === ''
}

function separateChildren(node: InlineParent): void {
  const children = node.children
  let separated: typeof children | undefined
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    if (runsJoin(children[at - 1], child)) {
      separated ??= children.slice(0, at)
      separated.push({ type: 'comment', form: 'braced', value: '' })
    }
    separated?.push(child)
  }
  if (separated !== undefined) node.children = separated
}
