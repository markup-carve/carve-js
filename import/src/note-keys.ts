import { forEachSlot, type Node } from '../../src/ast.ts'
import type { DocumentNode } from '../../src/index.ts'
import { footnoteMarkerEnd } from '../../src/lines.ts'

type FootnoteNode = Extract<Node, { type: 'footnote' }>

/** C2-B-082, C2-I-077: a footnote label holds no unescaped bracket and no line comment. */
function isSpellable(key: string): boolean {
  const marker = `[^${key}]: `
  return footnoteMarkerEnd(`${marker}x`, 0, marker.length + 1) === marker.length && !/[  ]%%/u.test(key)
}

function visitReferences(nodes: readonly Node[], visit: (node: Extract<Node, { type: 'footnote_ref' }>) => void): void {
  const pending = [...nodes].reverse()
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'footnote_ref') visit(node)
    const inner: Node[] = []
    forEachSlot(node, children => { for (const child of children) inner.push(child) })
    for (let at = inner.length - 1; at >= 0; at--) pending.push(inner[at]!)
  }
}

/** The note keys in the order of their numbers; a note without a call comes after the called ones. */
function keysByNumber(children: DocumentNode['children'], notes: ReadonlyMap<string, FootnoteNode>): string[] {
  const keys = new Set<string>()
  const order: string[] = []
  const call = (key: string): void => {
    if (keys.has(key) || !notes.has(key)) return
    keys.add(key)
    order.push(key)
  }
  let read = 0
  const readNotes = (): void => {
    while (read < order.length) visitReferences(notes.get(order[read++]!)!.children, node => { call(node.key) })
  }
  visitReferences(children.filter(node => node.type !== 'footnote'), node => { call(node.key) })
  readNotes()
  for (const key of notes.keys()) {
    call(key)
    readNotes()
  }
  return order
}

/**
 * C2-M-091: a note whose key no Carve label can hold takes its number as the key, or the next free one (carve#7491).
 * Returns the new key of each such note.
 */
export function respellNoteKeys(children: DocumentNode['children']): Map<string, string> {
  const respelled = new Map<string, string>()
  const footnotes = children.filter(node => node.type === 'footnote')
  if (footnotes.every(node => isSpellable(node.key))) return respelled
  const notes = new Map(footnotes.map(node => [node.key, node]))
  let number = 0
  for (const [index, key] of keysByNumber(children, notes).entries()) {
    if (isSpellable(key)) continue
    number = Math.max(number, index) + 1
    while (notes.has(String(number))) number++
    respelled.set(key, String(number))
  }
  for (const node of footnotes) node.key = respelled.get(node.key) ?? node.key
  visitReferences(children, node => { node.key = respelled.get(node.key) ?? node.key })
  return respelled
}
