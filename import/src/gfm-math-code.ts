import { forEachSlot, isInlineParent, type InlineParent, type Node } from '../../src/ast.ts'

/** carve-js#5935: math glued to a code span has no spelling, so the import keeps 0.1's braced comment between them. */
export function separateMathFromCode(nodes: readonly Node[], enableMath: boolean): void {
  if (!enableMath) return
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (isInlineParent(node)) separateChildren(node)
    forEachSlot(node, children => {
      for (const child of children) pending.push(child)
    })
  }
}

function separateChildren(node: InlineParent): void {
  const children = node.children
  let separated: typeof children | undefined
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    if (child.type === 'code' && children[at - 1]?.type === 'math') {
      separated ??= children.slice(0, at)
      separated.push({ type: 'comment', form: 'braced', value: '' })
    }
    separated?.push(child)
  }
  if (separated !== undefined) node.children = separated
}
