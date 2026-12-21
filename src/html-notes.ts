// The footnote section of spec/0.2/html.md (C2-H-089 to C2-H-091).
import { type Block, type DirectiveNode, type FootnoteNode, type InlineFootnoteNode, isBreak, type Node } from './ast.ts'
import { escapeAttribute, type Render } from './html-attributes.ts'
import {
  attr, finishBlock, isTextParagraph, isVisible, line, onlyComments, rawLine, tag, titleLines, writeBlocks,
} from './html-block-core.ts'
import type { DirectiveBody } from './html-placement.ts'
import { referenceOwners, writtenNotes } from './profile.ts'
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
  return r.discardedNoteRefs?.length ? writtenNotes(r.resolution, new Set(r.discardedNoteRefs)) : r.resolution.notes
}

// A failed renderer inside a definition may make later notes unreachable.
// Check their incoming references before running their writers. An independent
// path through already written notes stays live for the rest of the render.
class NoteReachability {
  private readonly owners: ReadonlyMap<string, Note>
  private readonly rooted = new Set<string>()
  private readonly gone = new Set<string>()
  private consumed = 0

  constructor(r: Render) { this.owners = referenceOwners(r.resolution) }

  private discard(discarded: readonly string[]): void {
    while (this.consumed < discarded.length) {
      const id = discarded[this.consumed++]
      if (id !== undefined) this.gone.add(id)
    }
  }

  reaches(note: Note, discarded: readonly string[]): boolean {
    this.discard(discarded)
    const pending = new Set([note])
    for (const current of pending) {
      for (const id of current.refIds) {
        if (this.gone.has(id)) continue
        const owner = this.owners.get(id)
        if (!owner || this.rooted.has(owner.id)) {
          if (current === note) this.rooted.add(note.id)
          return true
        }
        pending.add(owner)
      }
    }
    return false
  }
}

// Later note bodies may discard earlier backlinks. Keep each rendered body once
// and replace only the backlink run generated by writeNote in that body.
function writeNoteList(r: Render, notes: readonly Note[], level: number): void {
  const bodies = new ReturnedBodies()
  const start = r.out.length
  const discarded = r.discardedNoteRefs?.length ?? 0
  let surviving: NoteReachability | undefined
  const parts = new Map<string, { start: number, end: number, backlinks: string }>()
  for (const note of notes) {
    if (r.discardedNoteRefs && r.discardedNoteRefs.length !== discarded) {
      surviving ??= new NoteReachability(r)
      if (!surviving.reaches(note, r.discardedNoteRefs)) continue
    }
    const before = r.out.length
    writeNote(r, note, level, bodies.blocks(r, note))
    parts.set(note.id, { start: before, end: r.out.length, backlinks: r.backlinks })
  }
  if ((r.discardedNoteRefs?.length ?? 0) === discarded) return
  const output = r.out
  r.out = output.slice(0, start)
  for (const note of liveNotes(r)) {
    const part = parts.get(note.id)
    if (!part) continue
    const html = output.slice(part.start, part.end)
    const at = html.lastIndexOf(part.backlinks)
    r.out += at < 0 ? html : html.slice(0, at) + backlinksHtml(r, note) + html.slice(at + part.backlinks.length)
  }
}

/**
 * C2-H-089: the footnotes in one section, in number order. C2-H-158: the title and the label of
 * the directive that places it are its first children, and a title names it.
 */
export function writeNotes(r: Render, level: number, directive: DirectiveNode | null, children?: DirectiveBody): void {
  const start = r.out.length
  const notes = liveNotes(r)
  if (notes.length === 0) {
    if (directive) writeEmptyDirective(r, directive, level, children)
    return
  }
  r.out += children?.html ?? ''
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
  r.noteSection = r.out.slice(start + 1)
}

// C2-H-158: a placement with no surviving notes is an ordinary directive.
// Reuse both rendered parts, including the fallback of a failed renderer.
function writeEmptyDirective(r: Render, node: DirectiveNode, level: number, children?: DirectiveBody): void {
  line(r, level, `<div${tag(r, node, { base: [node.kind], alignStyle: true })}>`)
  const before = r.count
  titleLines(r, node, level + 1, null, children?.title)
  if (children?.html) r.out += children.indented()
  else if (r.count === before) rawLine(r, '')
  line(r, level, '</div>')
}
