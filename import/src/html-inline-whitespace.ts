// HTML inline whitespace, source edges and break diagnostics.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import type { Inline } from '../../src/index.ts'
import { content, isElement, isText, report, type HtmlContext } from './html-dom.ts'

const INLINE_SOURCES = new WeakMap<Inline, { leading: Html.ChildNode, trailing: Html.ChildNode }>()

export function sourced(children: Inline[], node: Html.ChildNode): Inline[] {
  for (const child of children) {
    if ((child.type === 'text' || child.type === 'soft_break') && !INLINE_SOURCES.has(child)) {
      INLINE_SOURCES.set(child, { leading: node, trailing: node })
    }
  }
  return children
}

/** Preserve both source edges when adjacent HTML text nodes become one inline node. */
export function coalesceWithSources(children: Inline[]): Inline[] {
  const result: Inline[] = []
  for (const child of children) {
    const previous = result.at(-1)
    if (previous?.type !== 'text' || child.type !== 'text') { result.push(child); continue }
    previous.value += child.value
    const first = INLINE_SOURCES.get(previous)
    const last = INLINE_SOURCES.get(child)
    if (first !== undefined && last !== undefined) INLINE_SOURCES.set(previous, { leading: first.leading, trailing: last.trailing })
  }
  return result
}

function horizontal(code: number): boolean { return code === 32 || code === 9 }

export function trimStart(value: string): string {
  let index = 0
  while (index < value.length && horizontal(value.charCodeAt(index))) index++
  return value.slice(index)
}

export function trimEnd(value: string): string {
  let index = value.length
  while (index > 0 && horizontal(value.charCodeAt(index - 1))) index--
  return value.slice(0, index)
}

function appendSoft(result: Inline[], child: Extract<Inline, { type: 'soft_break' }>): boolean {
  let changed = false
  const previous = result.at(-1)
  if (previous?.type === 'text') {
    const value = trimEnd(previous.value)
    if (value !== previous.value) { previous.value = value; changed = true }
    if (value === '') result.pop()
  }
  const before = result.at(-1)
  if (before?.type === 'soft_break' || before?.type === 'hard_break') return true
  result.push(child)
  return changed
}

/** C2-H-045, C2-H-195 row 5: a render writes a hard break as `<br>` and a line ending, so a line ending before it is layout. */
function appendHard(result: Inline[], child: Extract<Inline, { type: 'hard_break' }>): boolean {
  const dropped = result.at(-1)?.type === 'soft_break'
  if (dropped) result.pop()
  result.push(child)
  return dropped
}

function appendText(result: Inline[], child: Extract<Inline, { type: 'text' }>): boolean {
  const previous = result.at(-1)
  if (previous?.type !== 'soft_break' && previous?.type !== 'hard_break') { result.push(child); return false }
  const value = trimStart(child.value)
  const changed = value !== child.value
  if (value !== '') { child.value = value; result.push(child) }
  return changed || value === ''
}

export function normalizeBreaks(children: Inline[], node: Html.ChildNode, context: HtmlContext): Inline[] {
  let changedSource: Html.ChildNode | undefined
  const [result, changed] = collapseBreaks(children, (source, leading) => {
    const sources = INLINE_SOURCES.get(source)
    changedSource ??= (leading ? sources?.leading : sources?.trailing) ?? BREAK_SOURCES.get(source)
  })
  if (changed) report(context, changedSource ?? node, 'import-whitespace-normalized', 'HTML whitespace around a line ending removed')
  return result
}

function breakChangeSource(child: Inline, previous: Inline | undefined, previousText: string | undefined): Inline {
  if (child.type === 'soft_break' && previous?.type === 'text' && previous.value !== previousText) return previous
  if (child.type === 'hard_break' && previous?.type === 'soft_break') return previous
  return child
}

/** `normalizeBreaks` without the report: the children, and whether whitespace was removed. */
export function collapseBreaks(children: Inline[], onChange?: (source: Inline, leading: boolean) => void): [Inline[], boolean] {
  const result: Inline[] = []
  let changed = false
  for (const child of children) {
    const previous = result.at(-1)
    const previousText = previous?.type === 'text' ? previous.value : undefined
    let removed = false
    if (child.type === 'soft_break') removed = appendSoft(result, child)
    else if (child.type === 'hard_break') removed = appendHard(result, child)
    else if (child.type === 'text') removed = appendText(result, child)
    else result.push(child)
    if (removed) {
      changed = true
      onChange?.(breakChangeSource(child, previous, previousText), child.type === 'text')
    }
  }
  return [result, changed]
}

function edgeSpace(code: number, formFeed: boolean): boolean {
  return code === 32 || (code >= 9 && code <= 13 && code !== 11 && (formFeed || code !== 12))
}

function stripStart(value: string, formFeed = true): string {
  let index = 0
  while (index < value.length && edgeSpace(value.charCodeAt(index), formFeed)) index++
  return value.slice(index)
}

function stripEnd(value: string, formFeed = true): string {
  let index = value.length
  while (index > 0 && edgeSpace(value.charCodeAt(index - 1), formFeed)) index--
  return value.slice(0, index)
}

/**
 * Spans a denied image falls back to, whose alt text is trimmed at a block edge. An authored span keeps its edge
 * whitespace (carve#7454): the trim only passes through it to reach such a fallback.
 */
export const FALLBACK_SPANS = new WeakSet<Inline>()

/** C2-M-018: whitespace of every kind and a soft break at the start of the inline content of a block. */
function trimLeading(children: Inline[], formFeed = true, keep = false): boolean {
  let trimmed = false
  for (let first = children[0]; first !== undefined; first = children[0]) {
    if (first.type === 'span') return trimLeading(first.children, formFeed, !FALLBACK_SPANS.has(first)) || trimmed
    if (keep) break
    if (first.type === 'soft_break') children.shift()
    else if (first.type !== 'text' || stripStart(first.value, formFeed) === first.value) break
    else if (stripStart(first.value, formFeed) === '') children.shift()
    else first.value = stripStart(first.value, formFeed)
    trimmed = true
  }
  return trimmed
}

/** C2-M-018, C2-M-019: the same at the end, where a `<br>` renders no line either. */
function trimTrailing(children: Inline[], formFeed = true, dropped: Inline[] = [], keep = false): boolean {
  let trimmed = false
  for (let last = children.at(-1); last !== undefined; last = children.at(-1)) {
    if (last.type === 'span') return trimTrailing(last.children, formFeed, dropped, !FALLBACK_SPANS.has(last)) || trimmed
    if (keep) break
    if (last.type === 'soft_break' || last.type === 'hard_break') dropped.push(children.pop()!)
    else if (last.type !== 'text' || stripEnd(last.value, formFeed) === last.value) break
    else if (stripEnd(last.value, formFeed) === '') children.pop()
    else last.value = stripEnd(last.value, formFeed)
    trimmed = true
  }
  return trimmed
}

function trailingHorizontal(value: string): number {
  return value.length - trimEnd(value).length
}

/** The spaces and tabs that end the inline content, before any no-break space reads as a space (C2-M-111). */
export function stanzaTail(children: Inline[]): number {
  const end = children.at(-1)
  return end?.type === 'text' ? trailingHorizontal(end.value) : 0
}

/**
 * C2-M-018, C2-M-020: the `tail` spaces and tabs at the end of a line-block stanza (carve#7384). A line block keeps
 * U+000C and span edges, and spaces read from no-break spaces are content (C2-M-111).
 */
export function trimStanzaEnd(children: Inline[], tail: number, fallback: Html.ChildNode, context: HtmlContext): Inline[] {
  const end = children.at(-1)
  if (end?.type !== 'text') return children
  const count = Math.min(tail, trailingHorizontal(end.value))
  if (count === 0) return children
  if (count === end.value.length) children.pop()
  else end.value = end.value.slice(0, -count)
  report(context, INLINE_SOURCES.get(end)?.trailing ?? fallback, 'import-whitespace-normalized',
    'Whitespace at the edge of a block removed')
  return children
}

/** C2-M-018, C2-M-020: a soft break at the start or the end of a line-block stanza, reported at the text node of its line feed. */
export function dropEdgeBreak(children: Inline[], end: boolean, fallback: Html.ChildNode, context: HtmlContext): void {
  const edge = end ? children.at(-1) : children[0]
  if (edge?.type !== 'soft_break') return
  if (end) children.pop()
  else children.shift()
  report(context, INLINE_SOURCES.get(edge)?.trailing ?? fallback, 'import-whitespace-normalized',
    'Whitespace at the edge of a block removed')
}

/**
 * C2-H-043: a render writes `<br>` and one line feed, which is removed silently. Further line feeds and the spaces and
 * tabs around them are removed by C2-M-017 and reported once (carve#7431).
 */
export function dropRenderBreak(children: Inline[], fallback: Html.ChildNode, context: HtmlContext): void {
  const last = lastLeadingBreak(children)
  if (last === -1) return
  const run = children.splice(0, last + 1)
  const trimmed = trimLineStart(children)
  const changed = run.length > 1 ? run[0] : trimmed
  if (changed === undefined) return
  report(context, INLINE_SOURCES.get(changed)?.leading ?? fallback, 'import-whitespace-normalized',
    'HTML whitespace around a line ending removed')
}

/** The last soft break of the soft breaks, spaces and tabs that start the children, or -1. */
function lastLeadingBreak(children: Inline[]): number {
  let last = -1
  for (const [index, child] of children.entries()) {
    if (child.type === 'soft_break') last = index
    else if (child.type !== 'text' || trimStart(child.value) !== '') break
  }
  return last
}

/** The text at the start of the children, when it loses spaces or tabs. */
function trimLineStart(children: Inline[]): Inline | undefined {
  const first = children[0]
  if (first?.type !== 'text') return undefined
  const value = trimStart(first.value)
  if (value === first.value) return undefined
  if (value === '') children.shift()
  else first.value = value
  return first
}

/** `trimInlineEdges` without the report. */
export function trimEdges(children: Inline[]): Inline[] {
  trimLeading(children)
  trimTrailing(children)
  return children
}

/** A trimmed top-level text edge belongs to its text node, not an inline sibling with its own content. */
function edgeTextSource(nodes: Html.ChildNode[], leading: boolean): Html.ChildNode | undefined {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[leading ? index : nodes.length - 1 - index]!
    if (isText(node)) return node
  }
  return undefined
}

export function trimInlineEdges(children: Inline[], node: Html.ChildNode, context: HtmlContext,
  sources?: Html.ChildNode[]): Inline[] {
  // CommonMark strips spaces and tabs at a block's edges, not U+000C; a GFM table cell strips it (carve#7076).
  const formFeed = context.markdownEdges !== true || (isElement(node) && (node.tagName === 'td' || node.tagName === 'th'))
  const first = children[0]
  const last = children.at(-1)
  const leading = trimLeading(children, formFeed)
  const dropped: Inline[] = []
  const trailing = trimTrailing(children, formFeed, dropped)
  if (leading || trailing) reportEdgeLoss(node, context, sources, leading, first, last, dropped)
  return children
}

function reportEdgeLoss(node: Html.ChildNode, context: HtmlContext, sources: Html.ChildNode[] | undefined,
  leading: boolean, first: Inline | undefined, last: Inline | undefined, dropped: Inline[]): void {
  const raw = sources ?? (isElement(node) ? content(node) : [node])
  const source = trimmedSource(raw, leading, first, last, dropped)
  report(context, source ?? (leading ? raw[0] : raw.at(-1)) ?? node,
    'import-whitespace-normalized', 'Whitespace at the edge of a block removed')
  for (const br of dropped) reportDroppedBreak(context, br, raw.at(-1) ?? node)
}

function trimmedSource(raw: Html.ChildNode[], leading: boolean, first: Inline | undefined,
  last: Inline | undefined, dropped: Inline[]): Html.ChildNode | undefined {
  const edgeNode = leading ? first : last
  const edge = edgeNode === undefined ? undefined : INLINE_SOURCES.get(edgeNode)
  if (leading) return edge?.leading ?? edgeTextSource(raw, true)
  if (last?.type === 'text') return edge?.trailing ?? edgeTextSource(raw, false)
  return removedBreakSource(dropped) ?? edge?.trailing ?? edgeTextSource(raw, false)
}

function removedBreakSource(dropped: Inline[]): Html.ChildNode | undefined {
  const removed = dropped[0]
  return removed === undefined ? undefined : BREAK_SOURCES.get(removed) ?? INLINE_SOURCES.get(removed)?.trailing
}

/** carve#7250: the `<br>` each hard break was read from, so a removed break is reported at its element. */
export const BREAK_SOURCES: WeakMap<Inline, Html.Element> = new WeakMap()

/** carve#7250: reports what C2-M-052 kept on a break the import then removes. */
export function reportDroppedBreak(context: HtmlContext, node: Inline, fallback: Html.ChildNode): void {
  for (const name of breakAttributeNames(node)) {
    report(context, BREAK_SOURCES.get(node) ?? fallback, 'import-attribute-dropped', `Attribute ${name} of br dropped`)
  }
}

function breakAttributeNames(node: Inline): string[] {
  if (node.type !== 'hard_break') return []
  const names = node.lang === undefined ? [] : ['lang']
  if (node.dir !== undefined) names.push('dir')
  if (node.attrs?.id !== undefined) names.push('id')
  if (node.attrs?.classes !== undefined) names.push('class')
  return [...names, ...(node.attrs?.keyValues ?? []).map(([key]) => key)]
}
