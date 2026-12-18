import { lists } from './lists.ts'
import { orderedTasks, taskBoxSpacing } from './ordered-tasks.ts'
import { change, type Context } from '../context.ts'
import type { Node01, Pos } from '../engines.ts'
import { lineEnd, lineStart, lineText } from '../source.ts'
import { isAttributeGap, removeLine } from './lines.ts'

/** Carry the old block boundaries with a definition when it leaves its item (C2-B-081). */
function movedBody(ctx: Context, pos: Pos, blocks: Node01[]): string {
  const first = ctx.src.slice(pos.startOffset, lineEnd(ctx.lines, pos.startLine))
  const parts = [first]
  const starts = new Set(blocks.slice(1).map((block) => block.pos?.startLine))
  for (let line = pos.startLine + 1; line <= pos.endLine; line++) {
    const text = lineText(ctx.lines, line)
    if (starts.has(line)) parts.push('')
    parts.push(text.slice(Math.min(pos.startColumn - 1, text.length - text.trimStart().length)))
  }
  // An attached first paragraph can start directly on the definition marker.
  if (blocks[0]?.pos?.startLine === pos.startLine + 1 && /:\s*\+\s*$/u.test(first)) {
    parts.splice(0, 2, first.replace(/\+\s*$/u, '') + parts[1]!.trimStart())
  }
  return parts.join('\n')
}

function lift(ctx: Context, pos: Pos, itemEnds: Map<number, number>): void {
  const start = lineStart(ctx.lines, pos.startLine)
  const next = pos.endLine + 1
  const message = 'note moved out of its item with its original block boundaries'
  if (ctx.src.slice(start, pos.startOffset).trim() === '') {
    change(ctx, 'U-038', start, lineStart(ctx.lines, next), '', message)
    return
  }
  // The next paragraph supplies the item body only if the old item still owns it.
  const follower = lineText(ctx.lines, next)
  if ((itemEnds.get(pos.startLine) ?? 0) >= next && follower.trim() !== '') {
    change(ctx, 'U-038', pos.startOffset, lineStart(ctx.lines, next) + follower.length - follower.trimStart().length,
      '', message)
  } else {
    change(ctx, 'U-213', pos.startOffset, lineEnd(ctx.lines, pos.endLine), '{% %}\n', message)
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

/** A late alternative for edits that would otherwise split or overwrite a note move. */
export function noteBoundaries(ctx: Context): void {
  const positions = ctx.doc.footnoteDefPos as Record<string, Pos> | undefined
  const bodies = ctx.doc.footnoteDefs as Record<string, Node01[]> | undefined
  if (positions === undefined || bodies === undefined) return
  // Overlapping notes cannot be lifted as independent slices (including U-251).
  const notes = Object.entries(positions).sort((a, b) => a[1].startLine - b[1].startLine)
  if (notes.some(([, pos], i) => i > 0 && pos.startLine <= notes[i - 1]![1].endLine)) return
  lists(ctx)
  orderedTasks(ctx)
  taskBoxSpacing(ctx)
  const itemEnds = listItemEnds(ctx)
  const moved: string[] = []
  for (const [label, pos] of notes) {
    const next = pos.endLine + 1
    if (isAttributeGap(ctx, next) && /^\s/u.test(lineText(ctx.lines, next)) && lineText(ctx.lines, next + 1).trim() === '') {
      removeLine(ctx, 'U-003', next, 'unattached attribute at the end of the old note omitted')
    }
    if (pos.startColumn === 1 || !bodies[label]?.length) continue
    moved.push(movedBody(ctx, pos, bodies[label]))
    lift(ctx, pos, itemEnds)
  }
  const gap = ctx.src.endsWith('\n') ? '\n' : '\n\n'
  if (moved.length > 0) change(ctx, 'U-038', ctx.src.length, ctx.src.length, `${gap}${moved.join('\n\n')}\n`,
    'nested notes placed at document scope')
}
