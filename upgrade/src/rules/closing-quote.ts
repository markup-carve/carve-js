import { change, type Context, type Visit } from '../context.ts'
import { type Node01 } from '../engines.ts'

/** C2-I-104: the characters before a quote that make its next neighbor decide, and those that then close it. */
const READS_NEXT = new Set([':', '='])
const CLOSES_BEFORE = new Set([' ', '\t', '\n', '\u00a0', '.', ',', ';', ':', '!', '?', ')', ']'])
const TEXTS = new Set(['text', 'escaped_text', 'smart_punctuation'])
const BREAKS = new Set(['soft_break', 'hard_break', 'non_breaking_space'])

/** The first sibling of `visit` in the direction `step` that is no comment (C2-I-026). */
function neighbor(visit: Visit, step: 1 | -1): Node01 | undefined {
  let at = visit.index + step
  while (visit.siblings[at]?.type === 'comment') at += step
  return visit.siblings[at]
}

/** Whether 0.2 closes the straight quote of `visit` because it stands behind `:` or `=` and nothing it could open follows. */
export function closesBehindColon(ctx: Context, visit: Visit): boolean {
  const before = neighbor(visit, -1)
  // The last colon of a symbol is no colon to the quote behind it.
  if (before?.pos === undefined || !TEXTS.has(before.type) || !READS_NEXT.has(ctx.src[before.pos.endOffset - 1] ?? '')) return false
  const next = neighbor(visit, 1)
  if (next === undefined || BREAKS.has(next.type)) return true
  if (!TEXTS.has(next.type)) return false
  const at = next.pos?.startOffset ?? visit.node.pos!.endOffset
  return CLOSES_BEFORE.has(ctx.src[ctx.src[at] === '\\' ? at + 1 : at] ?? '')
}

/** The links whose key a pass has written; the findings list is new in every pass over the same tree. */
const labeled = new WeakMap<Context['findings'], Set<Node01>>()

/** Writes the key of the collapsed reference around `visit` as its label, since the change of its text changes the key. */
function keepKey(ctx: Context, visit: Visit): void {
  let link = visit.parent
  while (link !== null && link.node.type !== 'link') link = link.parent
  if (link === null) return
  const { href, ref, children } = link.node
  const textEnd = children?.at(-1)?.pos?.endOffset
  if (typeof ref !== 'string' || href === '' || textEnd === undefined || !ctx.src.startsWith('][]', textEnd)) return
  const links = labeled.get(ctx.findings) ?? new Set()
  if (links.has(link.node)) return
  labeled.set(ctx.findings, links.add(link.node))
  change(ctx, 'U-451', textEnd + 2, textEnd + 2, ref, 'key of a collapsed reference written out, since its text changes')
}

/** U-451: 0.1 opened every quote behind `:` or `=`; the opening glyph keeps the ones that 0.2 closes. */
export function closingQuote(ctx: Context, visit: Visit): void {
  const { node } = visit
  const start = node.pos!.startOffset
  if (node.kind !== 'left_double_quote' && node.kind !== 'left_single_quote') return
  if (ctx.src[start] !== '"' && ctx.src[start] !== "'" || !closesBehindColon(ctx, visit)) return
  change(ctx, 'U-451', start, start + 1, node.kind === 'left_double_quote' ? '\u201c' : '\u2018',
    'quote behind a colon or an equals sign that 0.1 opened written as the opening glyph')
  keepKey(ctx, visit)
}
