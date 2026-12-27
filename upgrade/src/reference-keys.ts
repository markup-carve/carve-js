import { type LinkNode } from '../../src/ast.ts'
import { isBoundarySpace } from '../../src/unicode.ts'
import { referenceLabel, target } from '../../src/write-inline-links.ts'
import { type Context, type Visit } from './context.ts'
import { type Edit, selectEdits } from './edits.ts'
import { type Node01 } from './engines.ts'

/** The text of a collapsed reference from `start` to `end`, and what takes the place of its empty label. */
interface Collapsed { start: number; end: number; tail: string }

/** C2-I-077: a line comment in a label takes its closing bracket. */
function holdsComment(key: string): boolean {
  for (let at = key.indexOf('%%', 1); at >= 0; at = key.indexOf('%%', at + 1)) if (isBoundarySpace(key.charCodeAt(at - 1))) return true
  return false
}

function inCell(visit: Visit): boolean {
  for (let at = visit.parent; at !== null; at = at.parent) if (at.node.type === 'table_cell') return true
  return false
}

/** The offset of the `][]` that closes `link`, or -1. A text behind an escaped pipe has no position in the 0.1 tree. */
function textEnd(src: string, link: Node01): number {
  const last = link.children?.at(-1)?.pos?.endOffset
  if (last !== undefined) return src.startsWith('][]', last) ? last : -1
  const { ref, rawRef } = link
  if (typeof ref !== 'string' || typeof rawRef !== 'string' || !rawRef.startsWith(`[${ref}][]`)) return -1
  const placed = link.children?.filter(({ pos }) => pos !== undefined).at(-1)?.pos?.endOffset ?? link.pos!.startOffset + 1
  const end = src.indexOf('][]', placed)
  return end < link.pos!.endOffset ? end : -1
}

/**
 * The old key as a label, or the destination where a label cannot hold the key. That loses the attributes of the
 * definition, which the HTML check refuses.
 */
function tailOf(visit: Visit, key: string): string {
  const { href, title } = visit.node
  if (!holdsComment(key)) return referenceLabel({} as LinkNode, key, inCell(visit))
  return target((typeof title === 'string' ? { tooltip: title } : {}) as LinkNode, String(href), inCell(visit))
}

/** The collapsed references of the tree, in source order. */
function collapsedReferences(ctx: Context): Collapsed[] {
  const found: Collapsed[] = []
  for (const visit of ctx.visits) {
    const { node } = visit
    if (node.type !== 'link' || node.pos === undefined || typeof node.ref !== 'string' || node.href === '') continue
    const end = textEnd(ctx.src, node)
    if (end >= 0) found.push({ start: node.pos.startOffset + 1, end, tail: tailOf(visit, node.ref) })
  }
  return found.sort((a, b) => a.start - b.start)
}

/** The index of the first of `edits`, which are in source order, that starts at or after `at`. */
function firstFrom(edits: readonly Edit[], at: number): number {
  let low = 0
  let high = edits.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (edits[middle]!.start < at) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * The text of a collapsed reference is its key. Returns a function that adds the old key as a label to every such
 * reference whose text one of the given edits changes.
 */
export function referenceKeys(ctx: Context): (edits: Edit[]) => Edit[] {
  let references: Collapsed[] | null = null
  return (edits) => {
    if (edits.length === 0 || !ctx.src.includes('][]')) return edits
    references ??= collapsedReferences(ctx)
    const labels: Edit[] = []
    for (const { start, end, tail } of references) {
      const edit = edits[firstFrom(edits, start)]
      if (edit === undefined || edit.end > end) continue
      labels.push({ start: end + 1, end: end + 3, text: tail, entry: edit.entry, sequence: edit.sequence, label: true })
    }
    return labels.length === 0 ? edits : selectEdits([...edits, ...labels])
  }
}
