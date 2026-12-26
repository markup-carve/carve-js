// The depth an element of a half-built parse5 tree is certain to keep.
import { html, type DefaultTreeAdapterTypes as Html } from 'parse5'

const $ = html.TAG_ID
const FORMATTING: ReadonlySet<html.TAG_ID> = new Set([
  $.A, $.B, $.BIG, $.CODE, $.EM, $.FONT, $.I, $.NOBR, $.S, $.SMALL, $.STRIKE, $.STRONG, $.TT, $.U,
])

/** The nodes from the child of `root` down to `node`; empty when `node` is not below `root`. */
function chainBelow(root: Html.ParentNode, node: Html.ParentNode, open: readonly Html.ParentNode[]): Html.ParentNode[] {
  const hosts = new Map<Html.ParentNode, Html.ParentNode>()
  for (const item of open) if ('content' in item) hosts.set(item.content, item)
  const chain: Html.ParentNode[] = []
  let at: Html.ParentNode | null | undefined = node
  while (at !== root) {
    if (!at) return []
    chain.push(at)
    at = 'tagName' in at ? at.parentNode : hosts.get(at)
  }
  return chain.reverse()
}

/**
 * How deep below `root` the open element `node` stays, whatever follows in the source. The adoption agency can still
 * move a special element out of a formatting element, and drops what lies between the two from its ancestors. So below
 * a formatting element only the special elements count for good, plus the elements since the last of them. A `form`
 * can leave the stack before its content does, so it can be lost too.
 */
export function settledDepth(root: Html.ParentNode, node: Html.ParentNode, open: readonly Html.ParentNode[],
  isSpecial: (element: Html.Element, tag: html.TAG_ID) => boolean): number {
  let kept = 0
  let run = 0
  let formatting = false
  for (const item of chainBelow(root, node, open)) {
    const tag = 'tagName' in item ? html.getTagID(item.tagName) : undefined
    formatting ||= tag !== undefined && FORMATTING.has(tag)
    if (!formatting) kept++
    else if ('tagName' in item && !isSpecial(item, html.getTagID(item.tagName))) run++
    else if (tag === $.FORM) run = 1
    else {
      kept++
      run = 0
    }
  }
  return kept + run
}
