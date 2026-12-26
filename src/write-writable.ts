// Escape maps use node identity, so a tree whose nodes stand at several places, or cannot be edited, is written from a copy.
import { type DocumentNode, forEachSlot, type Node } from './ast.ts'
import { isFixedSlot, needsLineEndCopy } from './write-fixed-slots.ts'
import { copySlotTree, positionSensitive } from './write-slot-copy.ts'
import { needsSnippetCopy } from './write-snippet-lines.ts'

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
  if (!occurrenceSensitive(node)) return false
  if (seen.has(node) || (node.type === 'text' && Object.isFrozen(node))) return true
  seen.add(node)
  return false
}

/** C2-W-067: the split of the marks around a hard break replaces the children of the paragraph of a cell. */
function isFixedCell(node: Node): boolean {
  return node.type === 'cell_paragraph' && Object.isFrozen(node)
}

/** Escape maps use node identity. A caller can reuse text at positions with different line rules. */
export function writableTree(document: DocumentNode): DocumentNode {
  const seen = new Set<Node>()
  const spaced = new Set<readonly Node[]>()
  const pending: Node[] = [document]
  const met = new Set<Node>()
  let fixedSlot = false
  let reused = false
  let commented = false
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined) break
    // A line comment takes what stands behind it at one place only (C2-I-024).
    reused ||= met.size === met.add(node).size
    commented ||= node.type === 'comment' && node.form === 'line'
    if ((reused && commented) || isFixedCell(node)) return copyOccurrences(document)
    if (needsOccurrenceCopy(node, seen) || needsSnippetCopy(node)) return copyOccurrences(document)
    if (node.type === 'text' && node.metadata === undefined) continue
    forEachSlot(node, children => {
      fixedSlot ||= isFixedSlot(children) || needsLineEndCopy(children, spaced)
      for (const child of children) pending.push(child)
    }, undefined, document.extensions)
    if (fixedSlot) return copyOccurrences(document)
  }
  return Object.isFrozen(document) ? copySlotTree(document) : document
}
