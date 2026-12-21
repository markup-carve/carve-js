// The footnote section of spec/0.2/html.md (C2-H-089 to C2-H-091).
import { type Block, type DirectiveNode, type FootnoteNode, type InlineFootnoteNode, isBreak, type Node } from './ast.ts'
import { escapeAttribute, type Render } from './html-attributes.ts'
import { attr, finishBlock, isTextParagraph, isVisible, line, onlyComments, writeBlocks, writeTitle } from './html-block-core.ts'
import { rendererOrigin } from './resolve-extension.ts'
import { type Note } from './resolve.ts'

/** C2-H-091: one backlink per reference of the note. */
function backlinksHtml(r: Render, note: Note): string {
  const label = r.settings.labels['footnoteBacklink'] ?? ''
  const single = note.refIds.length === 1
  return note.refIds.map((id, index) => {
    const ordinal = single ? '' : `<sup>${index + 1}</sup>`
    const text = escapeAttribute(single ? label : `${label} ${index + 1}`)
    return `<a href="${attr(r, 'href', `#${id}`)}" role="doc-backlink" aria-label="${text}">↩${ordinal}</a>`
  }).join(' ')
}

function noteCarriers(r: Render, note: Note): string {
  if (!r.settings.roundtrip) return ''
  if (note.definition === null) return ' data-carve-inline-footnote'
  return ` data-carve-footnote-label="${escapeAttribute(note.definition.key)}"`
}

type Body = FootnoteNode | InlineFootnoteNode

// Rendering a definition may itself invoke a renderer which returns a later note.
class ReturnedBodies {
  private readonly bodies = new Map<Node, Body>()
  private consumed = 0

  blocks(r: Render, note: Note): Block[] {
    const records = r.noteBodies ?? []
    while (this.consumed < records.length) {
      const body = records[this.consumed++]
      if (body) this.bodies.set(rendererOrigin(body), body)
    }
    return noteBlocks(this.bodies, note)
  }
}

/** The body of a note. C2-H-090: that of an inline footnote is one paragraph. */
function noteBlocks(bodies: ReadonlyMap<Node, Body>, note: Note): Block[] {
  const original = note.definition ?? note.inline
  if (original === null) return []
  const body = bodies.get(original) ?? original
  if (body.type === 'footnote') return body.children
  if (commentsAndBreaks(body.children)) return []
  return [{ type: 'paragraph', children: [...body.children] }]
}

/**
 * C2-H-019: an inline footnote body of comments and line breaks alone writes nothing; the breaks around its comment
 * lines are those of the note's own markup lines.
 */
function commentsAndBreaks(nodes: readonly Node[]): boolean {
  let comment = false
  for (const child of nodes) {
    if (child.type === 'comment') comment = true
    else if (!isBreak(child)) return false
  }
  return comment
}

/** C2-H-091: a raw block of another format writes nothing (C2-H-054), so it is not the last block that renders. */
function rendersInNote(r: Render, node: Node): boolean {
  return isVisible(r, node) && (node.type !== 'raw_block' || node.format === 'html')
}

function writeNote(r: Render, note: Note, level: number, blocks: Block[]): void {
  const visible = blocks.filter((block) => rendersInNote(r, block))
  const last = visible[visible.length - 1]
  r.backlinks = backlinksHtml(r, note)
  r.backlinkHost = isTextParagraph(last) && last.children.length > 0 && !onlyComments(last.children) ? last : null
  line(r, level, `<li id="${attr(r, 'id', note.id)}"${noteCarriers(r, note)}>`)
  finishBlock(r, writeBlocks(r, blocks, level + 1))
  if (r.backlinkHost === null) line(r, level + 1, `<p>${r.backlinks}</p>`)
  r.backlinkHost = null
  line(r, level, '</li>')
}

function liveNotes(r: Render): readonly Note[] {
  if (!r.discardedNoteRefs?.length) return r.resolution.notes
  const discarded = new Set(r.discardedNoteRefs)
  const notes: Note[] = []
  for (const note of r.resolution.notes) {
    const refIds = note.refIds.filter(id => !discarded.has(id))
    if (refIds.length) notes.push({ ...note, refIds })
  }
  return notes
}

/**
 * C2-H-089: the footnotes in one section, in number order. C2-H-158: the title and the label of
 * the directive that places it are its first children, and a title names it.
 */
export function writeNotes(r: Render, level: number, directive: DirectiveNode | null): void {
  const notes = liveNotes(r)
  if (notes.length === 0) return
  const id = directive === null ? undefined : r.resolution.labelIds.get(directive)
  const label = r.settings.labels['endnotes'] ?? ''
  const name = id === undefined ? `aria-label="${escapeAttribute(label)}"` : `aria-labelledby="${attr(r, 'aria-labelledby', id)}"`
  line(r, level, `<section role="doc-endnotes" ${name}>`)
  if (directive !== null) finishBlock(r, writeTitle(r, directive, level + 1, id ?? null))
  line(r, level + 1, '<hr>')
  line(r, level + 1, '<ol>')
  const bodies = new ReturnedBodies()
  for (const note of notes) writeNote(r, note, level + 2, bodies.blocks(r, note))
  line(r, level + 1, '</ol>')
  line(r, level, '</section>')
}
