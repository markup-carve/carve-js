import { forEachSlot, isInlineParent, type InlineParent, type Node } from '../../src/ast.ts'

/** A marker absent from authored text can pass a leading space through the HTML bridge. */
export function djotSpaceMarker(input: string): string | undefined {
  if (!input.includes('{%')) return undefined
  for (const marker of 'QZJX') if (!input.includes(marker)) return marker
  const used = new Set(input)
  for (let code = 0xE000; code <= 0xF8FF; code++) {
    const marker = String.fromCharCode(code)
    if (!used.has(marker)) return marker
  }
  let marker = '\uE000\uE000'
  while (input.includes(marker)) marker += marker
  return marker
}

/** Restore the tree before the writer spells the marker as a comment. */
export function restoreDjotSpaces(nodes: readonly Node[], sentinel: string): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    restoreDjotNode(pending.pop()!, pending, sentinel)
  }
}

function restoreDjotNode(node: Node, pending: Node[], sentinel: string): void {
  if (node.type === 'text') { node.value = node.value.replaceAll(sentinel, ''); return }
  if (node.type === 'image' && node.alt !== undefined) node.alt = node.alt.replaceAll(sentinel, '')
  const inline = isInlineParent(node)
  if (inline) protectLeadingSpace(node, sentinel)
  forEachSlot(node, (nodes, step) => {
    for (const child of nodes) if (!inline || step !== 'children' || child.type !== 'text') pending.push(child)
  })
}

function protectLeadingSpace(node: InlineParent, sentinel: string): void {
  const children = node.children
  let restored: typeof children | undefined
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    if (child.type === 'text' && child.value.startsWith(sentinel) &&
      (at === 0 || children[at - 1]?.type === 'soft_break' || children[at - 1]?.type === 'hard_break')) {
      restored ??= children.slice(0, at)
      restored.push({ type: 'comment', form: 'braced', value: '' })
    }
    if (child.type === 'text' && child.value.includes(sentinel)) child.value = child.value.replaceAll(sentinel, '')
    restored?.push(child)
  }
  if (restored !== undefined) node.children = restored
}
