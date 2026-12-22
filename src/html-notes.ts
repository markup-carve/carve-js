// The footnote section of spec/0.2/html.md (C2-H-089 to C2-H-091).
import { type Block, type DirectiveNode, type FootnoteNode, type InlineFootnoteNode, isBreak, type Node } from './ast.ts'
import { escapeAttribute, type Render } from './html-attributes.ts'
import {
  attr, finishBlock, isTextParagraph, isVisible, line, onlyComments, rawLine, tag, titleLines, writeBlocks,
} from './html-block-core.ts'
import { type DirectiveBody, DeferredOutput, SegmentLosses } from './html-placement.ts'
import { type NoteReference, reachedNotes, writtenNotes } from './note-references.ts'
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

export function liveNotes(r: Render): readonly Note[] {
  return r.discardedNoteRefs?.length ? writtenNotes(r.resolution.notes, new Set(r.discardedNoteRefs)) : r.resolution.notes
}

// A later note can be the only remaining path to an earlier one. Render an
// owner before following its references, then emit the bodies in number order.
function writeNoteList(r: Render, notes: readonly Note[], level: number): void {
  const bodies = new ReturnedBodies()
  if (!Object.keys(r.settings.renderers).length) {
    for (const note of notes) writeNote(r, note, level, bodies.blocks(r, note))
    return
  }
  writeDependentNotes(r, notes, level, bodies)
}

interface NotePart { start: number, end: number, backlinks: string, losses?: SegmentLosses }

function writeDependentNotes(r: Render, notes: readonly Note[], level: number, bodies: ReturnedBodies): void {
  const start = r.out.length
  const discarded = r.discardedNoteRefs?.length ?? 0
  let consumed = discarded
  const gone = new Set<NoteReference>()
  const parts = new Map<number, NotePart>()
  let reordered = false
  for (const note of reachedNotes(notes, gone)) {
    if (notes[parts.size] !== note) {
      reordered = true
      r.noteOutput ??= new DeferredOutput(r.losses)
    }
    const lossStart = r.losses.entries.length
    const before = r.out.length
    writeNote(r, note, level, bodies.blocks(r, note))
    const part: NotePart = { start: before, end: r.out.length, backlinks: r.backlinks }
    if (reordered) part.losses = new SegmentLosses(r.losses, lossStart)
    parts.set(note.number, part)
    while (r.discardedNoteRefs && consumed < r.discardedNoteRefs.length) {
      const node = r.discardedNoteRefs[consumed++]
      if (node) gone.add(node)
    }
  }
  if (!reordered && consumed === discarded && parts.size === notes.length) return
  assembleNotes(r, parts, start)
}

function assembleNotes(r: Render, parts: ReadonlyMap<number, NotePart>, start: number): void {
  const output = r.out
  r.out = output.slice(0, start)
  for (const note of liveNotes(r)) {
    const part = parts.get(note.number)
    if (!part) continue
    const html = output.slice(part.start, part.end)
    const at = html.lastIndexOf(part.backlinks)
    const body = at < 0 ? html : html.slice(0, at) + backlinksHtml(r, note) + html.slice(at + part.backlinks.length)
    r.out += r.noteOutput?.fill(body, part.losses) ?? body
  }
  delete r.noteOutput
}

/**
 * C2-H-089: the footnotes in one section, in number order. C2-H-158: the title and the label of
 * the directive that places it are its first children, and a title names it.
 */
export function writeNotes(r: Render, level: number, directive: DirectiveNode | null, children?: DirectiveBody): void {
  const notes = liveNotes(r)
  if (notes.length === 0) {
    if (directive) writeEmptyDirective(r, directive, level, children)
    return
  }
  r.out += children?.html ?? ''
  const start = r.out.length
  const id = directive === null ? undefined : r.resolution.labelIds.get(directive)
  const label = r.settings.labels['endnotes'] ?? ''
  const name = id === undefined ? `aria-label="${escapeAttribute(label)}"` : `aria-labelledby="${attr(r, 'aria-labelledby', id)}"`
  line(r, level, `<section role="doc-endnotes" ${name}>`)
  if (directive) titleLines(r, directive, level + 1, id ?? null, children?.title)
  line(r, level + 1, '<hr>')
  line(r, level + 1, '<ol>')
  writeNoteList(r, notes, level + 2)
  line(r, level + 1, '</ol>')
  line(r, level, '</section>')
  r.noteSection = { html: r.out.slice(start + 1), body: children?.html.slice(1) ?? '', level }
}

// C2-H-158: a placement with no surviving notes is an ordinary directive.
// Reuse both rendered parts, including the fallback of a failed renderer.
function writeEmptyDirective(r: Render, node: DirectiveNode, level: number, children?: DirectiveBody): void {
  line(r, level, `<div${tag(r, node, { base: [node.kind], alignStyle: true })}>`)
  const before = r.count
  titleLines(r, node, level + 1, null, children?.title)
  if (children?.html) r.out += children.html
  else if (r.count === before) rawLine(r, '')
  line(r, level, '</div>')
}

// C2-H-156 counts a directive only when it places the section. Reuse the
// collision-free sequence without modifying a reusable resolved tree.
export function releaseLabel(r: Render, directive: DirectiveNode): void {
  let available = r.resolution.labelIds.get(directive)
  if (!available) return
  const labelIds = new Map(r.resolution.labelIds)
  let after = false
  for (const [node, id] of labelIds) {
    if (node === directive) after = true
    else if (after) {
      labelIds.set(node, available)
      available = id
    }
  }
  labelIds.delete(directive)
  r.resolution = { ...r.resolution, labelIds }
}
