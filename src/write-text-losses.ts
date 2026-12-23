// C2-W-117, C2-W-124: texts whose value reads back changed beside a loss that the comparison named alone.
import { type DocumentNode, forEachSlot, isBreak, type Node, type TextNode } from './ast.ts'
import { standIn } from './diagnostics.ts'
import { lose, type RepairWriter } from './write-state.ts'

/** C2-A-175: the wrappers that are written as their content alone, so a lost one still writes its texts. */
const FLATTENED: ReadonlySet<Node['type']> = new Set(['small_caps', 'ruby', 'ruby_pair', 'inline_extension'])

interface Place { readonly node: Node, readonly fallbackOnly: boolean }

/**
 * Reports each written text that holds a line feed, which reads back as two nodes, and each text that a line comment
 * takes in. A write without a loss holds neither.
 */
export function loseChangedTexts(w: RepairWriter, document: DocumentNode): void {
  if (w.losses.entries.length === 0 || w.losses.entries.some((entry) => entry.code === 'writer-refused')) return
  const lost = new Set(w.losses.nodes.map((node) => node === null ? null : standIn(node)))
  const loseText = (text: TextNode): void => { if (!lost.has(text)) lose(w, text, 'value') }
  const pending: Place[] = [{ node: document, fallbackOnly: false }]
  for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
    const { node, fallbackOnly } = place
    if (node.type === 'include' || (lost.has(node) && !FLATTENED.has(node.type))) continue
    if (node.type === 'text' && node.value.includes('\n')) loseText(node)
    forEachSlot(node, (children, step) => {
      if (step.startsWith('metadata/') || (fallbackOnly && step !== 'fallback')) return
      for (const text of commentedTexts(children, lost)) loseText(text)
      for (const child of children) pending.push({ node: child, fallbackOnly: child.type === 'inline_extension' && lost.has(child) })
    }, undefined, document.extensions ?? [])
  }
}

/** The texts behind each line comment of `nodes` whose value is lost, up to the end of its line. */
function commentedTexts(nodes: readonly Node[], lost: ReadonlySet<Node | null>): TextNode[] {
  const texts: TextNode[] = []
  let open = false
  for (const node of nodes) {
    if (node.type === 'comment' && node.form === 'line') open = lost.has(node)
    else if (isBreak(node)) open = false
    else if (open && node.type === 'text' && node.value !== '') {
      texts.push(node)
      open = !node.value.includes('\n')
    }
  }
  return texts
}
