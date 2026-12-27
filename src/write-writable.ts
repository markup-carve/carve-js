// Escape maps use node identity, so a tree whose nodes stand at several places, or cannot be edited, is written from a copy.
import { type DocumentNode, forEachSlot, type Node } from './ast.ts'
import { isFixedSlot, needsLineEndCopy } from './write-fixed-slots.ts'
import { copySlotTree, positionSensitive } from './write-slot-copy.ts'
import { needsSnippetCopy } from './write-snippet-lines.ts'
import { isWideCell } from './write-span-limit.ts'

export function copyOccurrences(document: DocumentNode, copyText = false): DocumentNode {
  return copySlotTree(document, copyText)
}

// C2-I-036: the atoms that are no host of an attribute block.
export const NO_HOSTS: ReadonlySet<string> = new Set([
  'mention', 'tag', 'xref', 'comment', 'raw_inline', 'smart_punctuation', 'soft_break', 'hard_break',
])

/** Reusing an atom with a field loss must not merge two readback positions. */
export function attributedAtom(node: Node): boolean {
  return NO_HOSTS.has(node.type) && (('attrs' in node && node.attrs !== undefined) ||
    ('lang' in node && node.lang !== undefined) || ('dir' in node && node.dir !== undefined))
}

/** Attribute warnings must be resolved independently at every written position, and so must what ends a line. */
function occurrenceSensitive(node: Node): boolean {
  if (node.type === 'hard_break' || node.type === 'soft_break' || node.type === 'non_breaking_space') return true
  if (node.type === 'text') return positionSensitive(node.value)
  if (node.type === 'code') return node.value.includes('\n')
  return attributedAtom(node)
}

function needsOccurrenceCopy(node: Node, seen: Set<Node>): boolean {
  if (node.type !== 'text' && node.type !== 'code' && !NO_HOSTS.has(node.type) && node.type !== 'non_breaking_space') return false
  // Most nodes stand at one place, so what they hold is read only behind this test.
  const reused = seen.size === seen.add(node).size
  return (reused || (node.type === 'text' && Object.isFrozen(node))) && occurrenceSensitive(node)
}

/** C2-W-067, C2-W-117: the split of the marks around a hard break and the write beside a loss change the node for a time. */
function isFixedNode(node: Node): boolean {
  return 'children' in node && Object.isFrozen(node)
}

/** Whether a node stands at more than one place of the tree. */
function reusesNode(document: DocumentNode): boolean {
  const met = new Set<Node>()
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (met.size === met.add(node).size) return true
    if (node.type !== 'text' || node.metadata !== undefined) {
      forEachSlot(node, (children) => { for (const child of children) pending.push(child) }, undefined, document.extensions)
    }
  }
  return false
}

/** Escape maps use node identity. A caller can reuse text at positions with different line rules. */
export function writableTree(document: DocumentNode): DocumentNode {
  const seen = new Set<Node>()
  const spaced = new Set<readonly Node[]>()
  const pending: Node[] = [document]
  let fixedSlot = false
  let commented = false
  const enter = (children: readonly Node[]): void => {
    fixedSlot ||= isFixedSlot(children) || needsLineEndCopy(children, spaced)
    for (const child of children) pending.push(child)
  }
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    commented ||= node.type === 'comment' && node.form === 'line'
    // A count past the limit is cut for a time, which another place of the cell or its table must not see.
    if (isFixedNode(node) || isWideCell(node)) return copyOccurrences(document)
    if (needsOccurrenceCopy(node, seen) || needsSnippetCopy(node)) return copyOccurrences(document)
    if (node.type === 'text' && node.metadata === undefined) continue
    forEachSlot(node, enter, undefined, document.extensions)
    if (fixedSlot) return copyOccurrences(document)
  }
  // A line comment takes what stands behind it at one place only (C2-I-024).
  if (commented && reusesNode(document)) return copyOccurrences(document)
  return Object.isFrozen(document) ? copySlotTree(document) : document
}
