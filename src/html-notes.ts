// The footnote section of spec/0.2/html.md (C2-H-089 to C2-H-091).
import { type Block, type DirectiveNode, type FootnoteNode, type InlineFootnoteNode, isBreak, type Node } from './ast.ts'
import { escapeAttribute, type Render } from './html-attributes.ts'
import {
  attr, expandedBlocks, finishBlock, isTextParagraph, isVisible, line, rawLine, tag, titleLines, writeBlocks,
} from './html-block-core.ts'
import { onlyComments } from './comment-lines.ts'
import { DeferredOutput, type DirectiveContent, SegmentLosses } from './html-placement.ts'
import { writtenNotes } from './note-references.ts'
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

  body(r: Render, note: Note): Body | null {
    const records = r.noteBodies ?? []
    while (this.consumed < records.length) {
      const body = records[this.consumed++]
      if (body) this.bodies.set(rendererOrigin(body), body)
    }
    const original = note.definition ?? note.inline
    return original && (this.bodies.get(original) ?? original)
  }
}

/** The body of a note. C2-H-090: that of an inline footnote is one paragraph. */
function noteBlocks(body: Body | null): Block[] {
  if (body === null) return []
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

/** C2-H-091: the block that takes the backlinks, the last one that renders when it is written as `<p>`. */
function backlinkHost(r: Render, blocks: Block[]): Render['backlinkHost'] {
  // C2-N-075: the blocks of an expanded include stand in its place.
  const visible = expandedBlocks(blocks).filter((block) => rendersInNote(r, block))
  const last = visible[visible.length - 1]
  // C2-H-133: an include that was not expanded is a paragraph.
  if (last?.type === 'include') return last
  return isTextParagraph(last) && last.children.length > 0 && !onlyComments(last.children) ? last : null
}

function writeNote(r: Render, note: Note, level: number, blocks: Block[]): void {
  r.backlinks = backlinksHtml(r, note)
  r.backlinkHost = backlinkHost(r, blocks)
  line(r, level, `<li id="${attr(r, 'id', note.id)}"${noteCarriers(r, note)}>`)
  finishBlock(r, writeBlocks(r, blocks, level + 1))
  if (r.backlinkHost === null) line(r, level + 1, `<p>${r.backlinks}</p>`)
  r.backlinkHost = null
  line(r, level, '</li>')
}

export function liveNotes(r: Render): readonly Note[] {
  return r.noteRefs.anyDiscarded ? writtenNotes(r.resolution.notes, r.noteRefs) : r.resolution.notes
}

interface NotePart { note: Note, html: string, backlinks: string, body: Body | null, rawEscaped: boolean, losses?: SegmentLosses }

function withBacklinks({ html, backlinks }: NotePart, live: string): string {
  const at = html.lastIndexOf(backlinks)
  return at < 0 ? html : html.slice(0, at) + live + html.slice(at + backlinks.length)
}

// Write the bodies in number order. A renderer in a later note can still
// remove the only path to an earlier one, so such a note waits for the end.
export class NoteWriter {
  private readonly r: Render
  private readonly level: number
  private readonly bodies = new ReturnedBodies()
  private readonly parts = new Map<number, NotePart>()
  private later: DeferredOutput | undefined

  constructor(r: Render, level: number, later?: DeferredOutput) {
    this.r = r
    this.level = level
    this.later = later
  }

  collect(): void {
    const { r } = this
    const possible = new Set([0])
    const certain = new Set([0])
    for (const note of r.resolution.notes) {
      if (note.refs[0]?.owner !== 0 || r.noteRefs.anyDiscarded) {
        const owners = note.refs.filter(({ node }) => !r.noteRefs.has(node)).map(ref => ref.owner)
        if (!owners.some(owner => owner > note.number || possible.has(owner))) continue
        if (!owners.some(owner => certain.has(owner))) {
          this.later ??= r.noteOutput = new DeferredOutput(r.losses)
          possible.add(note.number)
          this.write(note)
          continue
        }
      }
      possible.add(note.number)
      certain.add(note.number)
      this.write(note)
    }
  }

  private write(note: Note): void {
    const { r } = this
    const previous = r.out
    const start = r.losses.entries.length
    const escaped = r.rawEscaped
    r.out = ''
    r.rawEscaped = false
    const body = this.bodies.body(r, note)
    writeNote(r, note, this.level, noteBlocks(body))
    const part: NotePart = { note, html: r.out, backlinks: r.backlinks, body, rawEscaped: r.rawEscaped }
    if (this.later) part.losses = new SegmentLosses(r.losses, start)
    this.parts.set(note.number, part)
    r.out = previous
    r.rawEscaped = escaped
  }

  /** Content after the section can return an edited note body or restore a reference. */
  complete(): void {
    const { r } = this
    const { notes } = r.resolution
    const rewritten = new Set<number>()
    const inside = new Map<number, Node[]>()
    for (const { refs } of notes) for (const { node, owner } of refs) {
      const nodes = inside.get(owner)
      if (nodes) nodes.push(node)
      else inside.set(owner, [node])
    }
    const originals = new Map(notes.map(note => [note.number, note]))
    const outdated = (note: Note): boolean => {
      const part = this.parts.get(note.number)
      return !part || (!rewritten.has(note.number) && part.body !== this.bodies.body(r, note))
    }
    for (let next = liveNotes(r).filter(outdated); next.length; next = liveNotes(r).filter(outdated)) {
      for (const { number } of next) {
        const note = originals.get(number)
        if (!note) continue
        rewritten.add(number)
        r.noteRefs.forget(inside.get(number) ?? [])
        this.write(note)
      }
    }
  }

  emit(): void {
    const { r } = this
    for (const note of liveNotes(r)) {
      const part = this.parts.get(note.number)
      if (!part) continue
      const html = note === part.note ? part.html : withBacklinks(part, backlinksHtml(r, note))
      r.rawEscaped ||= part.rawEscaped
      r.out += this.later?.fill(html, part.losses) ?? html
    }
    delete r.noteOutput
  }
}

function writeNoteList(r: Render, notes: readonly Note[], level: number): void {
  if (!Object.keys(r.settings.renderers).length) {
    for (const note of notes) writeNote(r, note, level, noteBlocks(note.definition ?? note.inline))
    return
  }
  const writer = new NoteWriter(r, level)
  writer.collect()
  writer.emit()
}

/**
 * C2-H-089: the footnotes in one section, in number order. C2-H-158: the title and the label of
 * the directive that places it are its first children, and a title names it.
 */
export function writeNotes(r: Render, level: number, directive: DirectiveNode | null, children?: DirectiveContent,
  writer?: NoteWriter): void {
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
  if (writer) writer.emit()
  else writeNoteList(r, notes, level + 2)
  line(r, level + 1, '</ol>')
  line(r, level, '</section>')
  r.noteSection = { html: r.out.slice(start + 1), body: children?.html.slice(1) ?? '', level }
}

// C2-H-158: a placement with no surviving notes is an ordinary directive.
// Reuse both rendered parts, including the fallback of a failed renderer.
function writeEmptyDirective(r: Render, node: DirectiveNode, level: number, children?: DirectiveContent): void {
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
