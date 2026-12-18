import { definitions, prefixLength } from './definitions.ts'
import { change, type Context } from '../context.ts'
import type { Node01, Pos } from '../engines.ts'
import { lineEnd, lineStart, lineText } from '../source.ts'
import { isAttributeGap, lastLine, quoteDepth, removeLine } from './lines.ts'

/** Carry the old block boundaries with a definition when it leaves its item (C2-B-081). */
function movedBody(ctx: Context, pos: Pos, blocks: Node01[]): string {
  const first = ctx.src.slice(pos.startOffset, lineEnd(ctx.lines, pos.startLine))
  const parts = [first]
  const starts = new Set(blocks.slice(1).map((block) => block.pos?.startLine))
  for (let line = pos.startLine + 1; line <= pos.endLine; line++) {
    const text = lineText(ctx.lines, line)
    if (starts.has(line)) parts.push('')
    parts.push(text.slice(Math.min(pos.startColumn - 1, prefixLength(text))))
  }
  // An attached first paragraph can start directly on the definition marker.
  if (parts[1] !== undefined && blocks[0]?.pos?.startLine === pos.startLine + 1 && /:\s*\+\s*$/u.test(first)) {
    parts.splice(0, 2, first.replace(/\+\s*$/u, '') + parts[1].trimStart())
  }
  return parts.join('\n')
}

function lift(ctx: Context, pos: Pos, itemEnds: Map<number, number>): void {
  const start = lineStart(ctx.lines, pos.startLine)
  const next = pos.endLine + 1
  const message = 'note moved out of its item with its original block boundaries'
  const prefix = ctx.src.slice(start, pos.startOffset)
  if (quoteDepth(prefix) > 0) {
    change(ctx, 'U-038', start, lineEnd(ctx.lines, pos.endLine), prefix.trimEnd(), message)
    return
  }
  if (prefix.trim() === '') {
    change(ctx, 'U-038', start, lineStart(ctx.lines, next), '', message)
    return
  }
  // The next paragraph supplies the item body only if the old item still owns it.
  const follower = lineText(ctx.lines, next)
  if ((itemEnds.get(pos.startLine) ?? 0) >= next && follower.trim() !== '') {
    change(ctx, 'U-038', pos.startOffset, lineStart(ctx.lines, next) + follower.length - follower.trimStart().length,
      '', message)
  } else {
    change(ctx, 'U-038', pos.startOffset, lineEnd(ctx.lines, pos.endLine), '{% %}\n', message)
  }
}

function listItemEnds(ctx: Context): Map<number, number> {
  const itemEnds = new Map<number, number>()
  for (const { node } of ctx.visits) {
    if (node.type === 'list_item' && node.pos !== undefined) {
      itemEnds.set(node.pos.startLine, node.pos.endLine)
    }
  }
  return itemEnds
}

interface PositionedNote { pos: Pos; blocks: Node01[] }

function positionedNotes(ctx: Context): PositionedNote[] {
  return Object.entries(ctx.doc.footnoteDefPos ?? {}).map(([label, pos]) => ({
    blocks: ctx.doc.footnoteDefs?.[label] ?? [],
    pos: { ...pos, endLine: lastLine(pos) },
  })).sort((a, b) => a.pos.startLine - b.pos.startLine)
}

function discardTrailingAttribute(ctx: Context, next: number): void {
  if (isAttributeGap(ctx, next) && /^\s/u.test(lineText(ctx.lines, next)) && lineText(ctx.lines, next + 1).trim() === '') {
    removeLine(ctx, 'U-003', next, 'unattached attribute at the end of the old note omitted')
  }
}

/** A late alternative for edits that would otherwise split or overwrite a note move. */
export function noteBoundaries(ctx: Context): void {
  const notes = positionedNotes(ctx)
  // Overlapping notes cannot be lifted as independent slices (including U-251).
  if (notes.some(({ pos }, i) => pos.startLine <= (notes[i - 1]?.pos.endLine ?? 0))) {
    definitions(ctx)
    return
  }
  const itemEnds = listItemEnds(ctx)
  const moved: string[] = []
  const starts = new Set<number>()
  const replaced = new Uint8Array(ctx.src.length + 1)
  const prior = ctx.findings.length
  for (const { pos, blocks } of notes) {
    const next = pos.endLine + 1
    discardTrailingAttribute(ctx, next)
    if (pos.startColumn === 1 || blocks.length === 0) continue
    starts.add(pos.startLine)
    moved.push(movedBody(ctx, pos, blocks))
    lift(ctx, pos, itemEnds)
  }
  for (const { edit } of ctx.findings.slice(prior)) {
    if (edit !== null) replaced.fill(1, edit.start, edit.end)
  }
  ctx.findings = ctx.findings.filter(({ edit }, i) => i >= prior || edit === null || !replaced[edit.start])
  definitions(ctx, starts)
  // Keep the retained definition ahead of any later duplicate the old reader ignored.
  if (moved.length > 0) change(ctx, 'U-038', 0, 0, `${moved.join('\n\n')}\n\n`,
    'nested notes placed at document scope')
}
