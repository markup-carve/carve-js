import { change, type Context } from '../context.ts'
import { type Node01 } from '../engines.ts'
import { lineStart } from '../source.ts'

function commentText(ctx: Context, comments: Node01[], start: number, line: number, end: number): string[] | null {
  let cursor = start
  const kept: string[] = []
  for (const comment of comments) {
    const pos = comment.pos
    if (pos === undefined) return null
    if (pos.startLine !== line || /\S/u.test(ctx.src.slice(cursor, pos.startOffset))) return null
    if (String(comment.content ?? '').trim() !== '') kept.push(ctx.src.slice(pos.startOffset, pos.endOffset))
    cursor = pos.endOffset
  }
  if (/\S/u.test(ctx.src.slice(cursor, end))) return null
  return kept
}

function replacement(ctx: Context, node: Node01): { start: number, end: number, text: string } | null {
  if (node.type !== 'paragraph' || node.blockImage !== true || node.pos === undefined) return null
  const children = node.children
  if (children === undefined || children.length < 2) return null
  const image = children.at(-1)
  if (image === undefined || image.type !== 'image' || image.pos === undefined || image.pos.startLine !== node.pos.startLine) return null
  const comments = children.slice(0, -1)
  if (comments.some((child) => child.type !== 'comment' || child.delimited !== true || child.pos === undefined)) return null
  const kept = commentText(ctx, comments, node.pos.startOffset, node.pos.startLine, image.pos.startOffset)
  if (kept === null) return null
  const marker = ctx.src.slice(lineStart(ctx.lines, node.pos.startLine), node.pos.startOffset)
  const continuation = marker.replace(/[^>\t ]/gu, ' ')
  const blank = continuation.trimEnd()
  const separator = `\n${blank}\n${continuation}`
  const text = kept.length === 0 ? '' : `${kept.join(separator)}${separator}`
  return { start: node.pos.startOffset, end: image.pos.startOffset, text }
}

/**
 * Comments before a lone image make a paragraph in 0.2. Empty ones are dropped (U-216),
 * comments with text move into their own paragraph (U-448), on every such line.
 */
export function blockImageComments(ctx: Context): void {
  for (const { node } of ctx.visits) {
    const output = replacement(ctx, node)
    if (output === null) continue
    if (output.text === '') change(ctx, 'U-216', output.start, output.end, '', 'the invisible comment before the block image was removed')
    else change(ctx, 'U-448', output.start, output.end, output.text, 'braced comments moved before the block image')
  }
}
