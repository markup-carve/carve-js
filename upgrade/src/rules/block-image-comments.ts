import { change, note, type Context } from '../context.ts'
import { type Node01, type Pos } from '../engines.ts'
import { lineStart, lineText } from '../source.ts'
import { isBlankInQuotes } from './lines.ts'

interface CommentRun { kept: string[]; empty: number }
interface MovedAttributes { start: number; prefix: string; lines: string[] }
interface Replacement { start: number; end: number; text: string; empty: number; kept: boolean; line: number }

function commentText(ctx: Context, comments: Node01[], start: number, line: number, end: number): CommentRun | null {
  let cursor = start
  const kept: string[] = []
  let empty = 0
  for (const comment of comments) {
    const pos = comment.pos
    if (pos === undefined) return null
    if (pos.startLine !== line || /\S/u.test(ctx.src.slice(cursor, pos.startOffset))) return null
    if (String(comment.content ?? '').trim() !== '') kept.push(ctx.src.slice(pos.startOffset, pos.endOffset))
    else empty++
    cursor = pos.endOffset
  }
  if (/\S/u.test(ctx.src.slice(cursor, end))) return null
  return { kept, empty }
}

function movedAttributes(ctx: Context, node: Node01): MovedAttributes | null {
  if (node.attrs === undefined || node.pos === undefined) return null
  const content: string[] = []
  let prefix = ''
  let first = node.pos.startLine
  for (let line = first - 1; line >= 1; line--) {
    const source = lineText(ctx.lines, line)
    if (isBlankInQuotes(source)) continue
    const brace = source.indexOf('{')
    const body = source.slice(brace).trimEnd()
    if (brace < 0 || !body.startsWith('{') || body.startsWith('{%') || body.startsWith('{{') || !body.endsWith('}')) break
    prefix = source.slice(0, brace)
    content.unshift(body)
    first = line
  }
  return content.length === 0 ? null : { start: lineStart(ctx.lines, first), prefix, lines: content }
}

function rewriteText(ctx: Context, node: Node01, pos: Pos, run: CommentRun): { start: number; text: string } {
  const marker = ctx.src.slice(lineStart(ctx.lines, pos.startLine), pos.startOffset)
  const continuation = marker.replace(/[^>\t ]/gu, ' ')
  const blank = continuation.trimEnd()
  const separator = `\n${blank}\n${continuation}`
  const attributes = movedAttributes(ctx, node)
  if (run.kept.length === 0) return attributes === null
    ? { start: pos.startOffset, text: '' }
    : { start: attributes.start, text: `${attributes.prefix}${attributes.lines.join(`\n${continuation}`)}\n${continuation}` }
  if (attributes === null) return { start: pos.startOffset, text: `${run.kept.join(separator)}${separator}` }
  return { start: attributes.start,
    text: `${attributes.prefix}${run.kept.join(separator)}${separator}${attributes.lines.join(`\n${continuation}`)}\n${continuation}` }
}

function replacement(ctx: Context, node: Node01): Replacement | null {
  if (node.type !== 'paragraph' || node.blockImage !== true || node.pos === undefined) return null
  const children = node.children
  if (children === undefined || children.length < 2) return null
  const image = children.at(-1)
  if (image === undefined || image.type !== 'image' || image.pos === undefined || image.pos.startLine !== node.pos.startLine) return null
  const comments = children.slice(0, -1)
  if (comments.some((child) => child.type !== 'comment' || child.delimited !== true || child.pos === undefined)) return null
  const run = commentText(ctx, comments, node.pos.startOffset, node.pos.startLine, image.pos.startOffset)
  if (run === null) return null
  const rewritten = rewriteText(ctx, node, node.pos, run)
  return { ...rewritten, end: image.pos.startOffset, empty: run.empty,
    kept: run.kept.length > 0, line: node.pos.startLine }
}

/** U-448 incorporates the blank-line removal that U-031 already planned above an attached attribute. */
function absorbAttributeGaps(ctx: Context, output: Replacement): void {
  if (output.start >= lineStart(ctx.lines, output.line)) return
  for (const finding of ctx.findings) {
    const edit = finding.edit
    if (finding.record.entry === 'U-031' && edit !== null && edit.start >= output.start && edit.end <= output.end)
      finding.edit = null
  }
}

/**
 * Comments before a lone image make a paragraph in 0.2. Empty ones are dropped (U-216),
 * comments with text move into their own paragraph (U-448), on every such line.
 */
export function blockImageComments(ctx: Context): void {
  for (const { node } of ctx.visits) {
    const output = replacement(ctx, node)
    if (output === null) continue
    absorbAttributeGaps(ctx, output)
    if (!output.kept) change(ctx, 'U-216', output.start, output.end, output.text,
      'the invisible comment before the block image was removed')
    else change(ctx, 'U-448', output.start, output.end, output.text, 'braced comments moved before the block image')
    for (let index = output.kept ? 0 : 1; index < output.empty; index++)
      note(ctx, 'U-216', output.line, 'another invisible comment before the block image was removed')
  }
}
