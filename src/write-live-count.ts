// C2-W-088: whether a source reads as nothing but what its tree holds, by the numbers of its constructs alone. Most writes
// with a loss do, and then no letter of the two is compared (write-live-text.ts).
import { type DocumentNode, forEachSlot, type Node } from './ast.ts'
import { pushAll } from './arrays.ts'
import { type Construct, meaningsOf, shownOf } from './write-live-constructs.ts'

/** What each spelling of an attribute, a raw format, a target or an extension holds, also over several texts. */
const SPELLS = /[<{[\]`]/u

/** Whether a text can spell a construct of this kind in the place of the node. An inline extension is never counted. */
const isSpellable = ({ part }: Pick<Construct, 'part'>): boolean => part === 'attribute' || part === 'raw' || part === 'target'

/** Whether the writer can write something else for `node` than its slots and its value. */
function isCopied(node: Node): boolean {
  return node.type.endsWith('_extension') || node.type === 'citation_group'
}

/** Whether `node` or its marks can stand for a text: an empty span leaves its attributes as one. */
function spells(node: Node): boolean {
  return SPELLS.test(shownOf(node)) || ((node.type === 'code' || node.type === 'math') && node.value === '')
}

/** Calls `visit` for each node of `root` until it returns false, and returns whether it never did. */
function everyNode(root: DocumentNode, visit: (node: Node) => boolean): boolean {
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!visit(node)) return false
    forEachSlot(node, (children) => { pushAll(pending, children) }, undefined, root.extensions)
  }
  return true
}

/**
 * Whether `read`, the parse of a source, surely holds no construct that `document` does not hold: none more often, and
 * none that a text of `document` could spell or that a reference could give another meaning. False where that is open.
 */
export function holdsNoOther(document: DocumentNode, read: DocumentNode): boolean {
  const left = new Map<string, number>()
  let hasSpelling = false
  const isCounted = everyNode(document, (node) => {
    if (isCopied(node)) return false
    hasSpelling ||= spells(node)
    for (const { key } of meaningsOf(node)) left.set(key, (left.get(key) ?? 0) + 1)
    return true
  })
  return isCounted && everyNode(read, (node) => {
    if (isCopied(node) || ((node.type === 'link' || node.type === 'image') && node.key !== undefined)) return false
    return meaningsOf(node).every((meaning) => {
      const count = left.get(meaning.key) ?? 0
      left.set(meaning.key, count - 1)
      return count > 0 && !(hasSpelling && isSpellable(meaning))
    })
  })
}
