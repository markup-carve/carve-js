// C2-W-117, C2-W-124: losses that no comparison names on its own: texts that read back changed beside another loss, and
// what a line end takes. Only nodes that stand in the source are reported.
import { type DocumentNode, forEachSlot, isBreak, isQualifiedExtension, type Node, type TextNode, writtenCaption } from './ast.ts'
import { pushAll } from './arrays.ts'
import { addFinding, standIn } from './diagnostics.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { holdsFallback, lose, type RepairWriter } from './write-state.ts'
import type { LineEndLosses } from './write-trim.ts'

/** C2-A-175: the wrappers that are written as their content alone, so a lost one still writes its texts. */
const FLATTENED: ReadonlySet<Node['type']> = new Set(['small_caps', 'ruby', 'ruby_pair'])

/** The slots of `node` that the writer wrote; an extension writes its source or its fallback (C2-W-116). */
function writtenSlots(node: Node, fallbacks: ReadonlySet<Node | null>, document: DocumentNode): (readonly Node[])[] {
  const slots: (readonly Node[])[] = []
  const extension = isQualifiedExtension(node)
  const usesFallback = fallbacks.has(node)
  const only = usesFallback && 'fallback' in node && node.fallback !== undefined ? 'fallback' : 'children'
  forEachSlot(node, (children, step) => {
    if (!isWrittenSlot(node, step) || (extension && !(usesFallback && step === only))) return
    slots.push(children)
  }, undefined, document.extensions ?? [])
  // The caption of a code block that an extension stands for follows the source of the extension.
  const caption = extension && !usesFallback ? writtenCaption(node) : undefined
  if (caption !== undefined) slots.push([caption])
  return slots
}

/** The lost extensions whose fallback stands in the source. */
function writtenFallbacks(w: RepairWriter): Set<Node | null> {
  return new Set(w.losses.nodes.filter((_, at) => {
    const entry = w.losses.entries[at]
    return entry !== undefined && holdsFallback(entry)
  }))
}

/** Reports the loss of each node of `parts` at the node it is a part of, once for all its parts. */
export function losePartsAsOne(w: RepairWriter, parts: ReadonlySet<Node>): void {
  const { entries, nodes, steps } = w.losses
  if (parts.size === 0 || !nodes.some((node) => node !== null && parts.has(node))) return
  w.losses.entries = []
  w.losses.nodes = []
  const lost: [Node, string | null][] = []
  entries.forEach((entry, at) => {
    const node = nodes[at] ?? null
    if (node === null || !parts.has(node)) addFinding(w.losses, node, entry)
    else lost.push([standIn(node), steps?.get(entry)?.slice(1) ?? null])
  })
  for (const [node, field] of lost) lose(w, node, field)
}

/** Reports what the line ends of the written nodes took from the tree. */
export function loseLineEnds(w: RepairWriter, document: DocumentNode, lost: LineEndLosses): void {
  if (lost.length === 0) return
  const fallbacks = writtenFallbacks(w)
  const written = new Set<Node>()
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    written.add(node)
    for (const children of writtenSlots(node, fallbacks, document)) pushAll(pending, children)
  }
  for (const [node, field] of lost) if (written.has(node)) lose(w, node, field)
}

/**
 * Reports each written text that holds a line feed, which reads back as two nodes, and each text that a line comment
 * takes in, except the fields in `compared`. A write without a loss holds neither.
 */
export function loseChangedTexts(w: RepairWriter, document: DocumentNode, compared: ReadonlySet<Node>): void {
  if (w.losses.entries.length === 0 || w.losses.entries.some((entry) => entry.code === 'writer-refused')) return
  const lost = new Set(w.losses.nodes.map((node) => node === null ? null : standIn(node)))
  const fallbacks = writtenFallbacks(w)
  const changed: TextNode[] = []
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (lost.has(node) && !FLATTENED.has(node.type) && !fallbacks.has(node)) continue
    if (node.type === 'text' && node.value.includes('\n')) changed.push(node)
    for (const children of writtenSlots(node, fallbacks, document)) {
      pushAll(changed, commentedTexts(children, lost, (child) => writtenSlots(child, fallbacks, document)))
      pushAll(pending, children)
    }
  }
  for (const text of changed) if (!lost.has(text) && !compared.has(text)) lose(w, text, 'value')
}

type Slots = (node: Node) => (readonly Node[])[]

/** The texts behind each line comment of `nodes` whose value is lost, up to the end of its line. */
function commentedTexts(nodes: readonly Node[], lost: ReadonlySet<Node | null>, slots: Slots): TextNode[] {
  const texts: TextNode[] = []
  let open = false
  for (const node of nodes) {
    if (open && node.type === 'text' && node.value !== '') texts.push(node)
    if (node.type === 'comment' && node.form === 'line') open = lost.has(node)
    if (open && holdsLineEnd(node, slots)) open = false
  }
  return texts
}

/** Whether a line can end inside `node`. A line comment is written on one line. */
function holdsLineEnd(node: Node, slots: Slots): boolean {
  if (node.type === 'comment' && node.form === 'line') return false
  const written = node.type === 'citation_group' ? node.raw : 'value' in node ? node.value : ''
  if (isBreak(node) || (typeof written === 'string' && written.includes('\n'))) return true
  const inside = slots(node)
  // An extension without a written slot stands as its source.
  if (node.type === 'inline_extension' && inside.length === 0) return node.source?.body.includes('\n') === true
  return inside.some((children) => children.some((child) => holdsLineEnd(child, slots)))
}
