import { forEachSlot, SOURCE_ORDER, type Node } from '../../src/ast.ts'
import type { DocumentNode } from '../../src/index.ts'
import { footnoteMarkerEnd } from '../../src/lines.ts'

type FootnoteNode = Extract<Node, { type: 'footnote' }>

/** C2-B-082, C2-I-077: a footnote label holds no unescaped bracket and no line comment. */
function isSpellable(key: string): boolean {
  const marker = `[^${key}]: `
  return footnoteMarkerEnd(`${marker}x`, 0, marker.length + 1) === marker.length && !/[  ]%%/u.test(key)
}

type NoteNode = Extract<Node, { type: 'footnote' | 'footnote_ref' | 'inline_footnote' }>

/** Visits the notes and note references in document order, also those in titles and captions. */
function visitNotes(nodes: readonly Node[], visit: (node: NoteNode) => void): void {
  const pending = [...nodes].reverse()
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'footnote_ref' || node.type === 'footnote' || node.type === 'inline_footnote') visit(node)
    const inner: Node[] = []
    forEachSlot(node, children => { for (const child of children) inner.push(child) }, SOURCE_ORDER)
    for (let at = inner.length - 1; at >= 0; at--) pending.push(inner[at]!)
  }
}

/** The number of each note key; a note without a call comes after the called ones. */
function noteNumbers(children: DocumentNode['children'], notes: ReadonlyMap<string, FootnoteNode>): Map<string, number> {
  const numbers = new Map<string, number>()
  const called: FootnoteNode[] = []
  let last = 0
  const call = (key: string): void => {
    const note = notes.get(key)
    if (note === undefined || numbers.has(key)) return
    numbers.set(key, ++last)
    called.push(note)
  }
  const read = (nodes: readonly Node[]): void => {
    visitNotes(nodes, node => {
      if (node.type === 'inline_footnote') last++
      else if (node.type === 'footnote_ref') call(node.key)
    })
  }
  let at = 0
  read(children.filter(node => node.type !== 'footnote'))
  for (const key of ['', ...notes.keys()]) {
    call(key)
    while (at < called.length) read(called[at++]!.children)
  }
  return numbers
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
  let last = 0
  for (const [key, number] of noteNumbers(children, notes)) {
    if (isSpellable(key)) continue
    last = Math.max(last + 1, number)
    while (notes.has(String(last))) last++
    respelled.set(key, String(last))
  }
  renameNotes(children, respelled)
  return respelled
}

export function renameNotes(children: DocumentNode['children'], keys: ReadonlyMap<string, string>): void {
  visitNotes(children, node => {
    if (node.type !== 'inline_footnote') node.key = keys.get(node.key) ?? node.key
  })
}
