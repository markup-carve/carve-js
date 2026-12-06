// Inline HTML to Carve inline nodes: foreign markup, and the elements and carriers of a 0.2 render (C2-H-072 to C2-H-101).
import { droppedMark, inlineSnippet } from './html-snippets.ts'
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import {
  type Block, type DocumentNode, foldLabel, type Inline, type LinkReferenceDefinitionNode, parse, type ParagraphNode,
  type RubyPairNode, writeWithDiagnostics,
} from '../../src/index.ts'
import { writerHasLoss } from '../../src/write.ts'
import {
  at, attr, attrs, classList, content, elements, has, ignoredCarrier, isComment, isElement, isText, oneLine, plain,
  renamedKeys, report, withoutClasses, withoutKeys, isRawFormat, isRawSpan, type HtmlContext, type NoteEntry,
} from './html-dom.ts'
import { isRangeEnd, rangedComment } from './html-ranged-comment.ts'
import { isAuthoredMarkup, isBacklink, isNoteRef } from './html-notes.ts'
import { codeValue, dropElement, isBlockElement, isOrphan, keepsRaw, rawValue, treatment } from './html-elements.ts'
import {
  altLines, coalesce, ImportLimitError, isBlockImage, isKey, lineEdges, paragraph, safeUrl, softText, spelledUrl, text, withDestination,
} from './kit.ts'
import { append } from '../../src/append.ts'
import { copyCost } from '../../src/snippet-expand.ts'

const EDGE_ELEMENTS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'dt', 'caption', 'figcaption']

export function inlineChildren(node: Html.Element, context: HtmlContext, nodes: Html.ChildNode[] = content(node)): Inline[] {
  const children = normalizeBreaks(coalesceWithSources(separatedContent(nodes, context)), node, context)
  return EDGE_ELEMENTS.includes(node.tagName) ? trimInlineEdges(children, node, context) : children
}

/** Whether `item` starts or ends with whitespace or a break, its own or that of the content at its edge. */
function isSpacing(item: Inline, end: boolean): boolean {
  let edge: Inline | undefined = item
  while (edge !== undefined && isLineParent(edge)) edge = edge.children.at(end ? -1 : 0)
  if (edge === undefined) return false
  if (edge.type === 'text') return (end ? /\s$/u : /^\s/u).test(edge.value)
  return isBreak(edge)
}

const TABLE_PARTS: ReadonlySet<string> = new Set(['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'])

/** Whether `node` starts and ends lines of its own; a dropped element such as `<meta>` shows nothing. */
function separates(node: Html.ChildNode): boolean {
  return isElement(node) && (TABLE_PARTS.has(node.tagName) || (isBlockElement(node) && treatment(node) !== 'drop'))
}

/** C2-M-014: the inline content of `nodes`, where a space keeps a block element apart from the content beside it. */
function separatedContent(nodes: Html.ChildNode[], context: HtmlContext): Inline[] {
  const result: Inline[] = []
  let boundary = false
  for (const node of nodes) {
    const items = inline(node, context)
    const block = separates(node)
    boundary ||= block
    const first = items[0]
    if (first === undefined) continue
    const last = result.at(-1)
    if (boundary && last !== undefined && !isSpacing(last, true) && !isSpacing(first, false)) {
      result.push({ type: 'text', value: ' ' })
    }
    append(result, items)
    boundary = block
  }
  return result
}

const INLINE_SOURCES = new WeakMap<Inline, { leading: Html.ChildNode, trailing: Html.ChildNode }>()

function sourced(children: Inline[], node: Html.ChildNode): Inline[] {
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
const FALLBACK_SPANS = new WeakSet<Inline>()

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
const BREAK_SOURCES = new WeakMap<Inline, Html.Element>()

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

/** C2-H-002, C2-H-195 row 3: a no-break space is the character in text, in every document. */
function textNodes(value: string): Inline[] {
  return softText(value)
}

export function inline(node: Html.ChildNode, context: HtmlContext): Inline[] {
  if (isText(node)) return sourced(textNodes(node.value), node)
  if (isComment(node)) return sourced(rawInline(node, context), node)
  if (isElement(node)) return context.dropped?.has(node) === true ? [] : sourced(inlineElement(node, context), node)
  report(context, node, 'import-element-dropped', 'Doctype dropped')
  return []
}

/** C2-M-065, C2-M-066: a comment or raw element in inline content. */
function rawInline(node: Html.ChildNode, context: HtmlContext): Inline[] {
  return keepsRaw(node, context) ? [{ type: 'raw_inline', format: 'html', value: rawValue(node) }] : []
}

/** C2-M-056, C2-M-058: the treatment of an element in inline content, before the element is read by its row. */
function treated(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const kind = treatment(node)
  if (kind === 'drop') return dropElement(node, context)
  // C2-M-066: an `<input>` that is no task box, which its item reads, is raw.
  if (kind === 'raw' || node.tagName === 'input') return rawInline(node, context)
  if (kind === 'unwrap' || isOrphan(node)) {
    if (node.tagName !== 'html' && node.tagName !== 'body') report(context, node, 'import-element-mapped', `HTML ${node.tagName} unwrapped`)
    return inlineChildren(node, context)
  }
  // C2-M-014: a block element in inline content is a span of its inline content.
  if (kind === 'map' && !isBlockElement(node)) return undefined
  report(context, node, 'import-element-mapped', `HTML ${node.tagName} read as a span`)
  return [{ type: 'span', children: inlineChildren(node, context), ...attrs(context, node) }]
}

function inlineElement(node: Html.Element, context: HtmlContext): Inline[] {
  const use = inlineSnippet(node, context)
  if (use !== undefined) return use
  const nodes = nonEmpty(elementInline(node, context), node, context)
  return context.splitLines === true ? nodes.flatMap(item => splitAtBreaks(item, node, context)) : nodes
}

type Parent = Exclude<Extract<Inline, { children: Inline[] }>, { type: 'inline_footnote' | 'citation_group' }>

/** The inline nodes whose content stands in their line; a note has lines of its own. */
function isLineParent(item: Inline): item is Parent {
  return 'children' in item && item.type !== 'inline_footnote' && item.type !== 'citation_group'
}

function isBreak(child: Inline): boolean { return child.type === 'soft_break' || child.type === 'hard_break' }

/** The children between two breaks, and the break that ends them. */
interface Part { children: Inline[], end?: Inline }

/** The inline content of a stanza as its lines (carve#7425). */
export function partsAtBreaks(children: Inline[]): Part[] {
  let part: Part = { children: [] }
  const parts = [part]
  for (const child of children) {
    if (isBreak(child)) {
      part.end = child
      parts.push(part = { children: [] })
    } else part.children.push(child)
  }
  return parts
}

/**
 * carve#7425, C2-H-186: an inline element around a line end of a stanza is one copy per line with the breaks between
 * them. A copy that holds nothing is not written; when none holds anything, C2-M-069 reads the empty element.
 */
function splitAtBreaks(item: Inline, node: Html.Element, context: HtmlContext): Inline[] {
  if (!isLineParent(item) || !item.children.some(isBreak)) return [item]
  const parts = partsAtBreaks(item.children)
  const empty = { ...item, children: [] }
  const result: Inline[] = parts.every(part => part.children.length === 0)
    ? nonEmpty([lineCopy(item, [], true)], node, context) : []
  let cost: number | undefined
  for (const { children, end } of parts) {
    if (children.length > 0) {
      const first = cost === undefined
      cost ??= copyCost(empty)
      if (first || drawCopy(cost, node, context)) result.push(lineCopy(item, children, first))
      else append(result, children)
    }
    if (end !== undefined) result.push(end)
  }
  return result
}

/** C2-M-119: draws one copy on the budget of the import; the first copy that does not fit is reported. */
function drawCopy(cost: number, node: Html.Element, context: HtmlContext): boolean {
  const budget = context.copyBudget
  if (cost <= budget.left) {
    budget.left -= cost
    chargeNode(context)
    return true
  }
  if (!budget.reported) {
    budget.reported = true
    report(context, node, 'import-structure-repaired',
      `A line of a stanza keeps its content without <${node.tagName}>: the copies of elements for the lines reached their budget`)
  }
  return false
}

/** The copy of `item` on one line; an id stays on the first one (C2-M-072). */
function lineCopy(item: Parent, children: Inline[], first: boolean): Inline {
  const copy = { ...item, children }
  if (!first && item.attrs !== undefined) {
    const { id: _, ...attrs } = item.attrs
    if (Object.keys(attrs).length > 0) copy.attrs = attrs
    else delete copy.attrs
  }
  for (const map of [REFERENCE_FORMS, BRACKET_KEYS]) {
    const element = map.get(item)
    if (element !== undefined) map.set(copy, element)
  }
  return copy
}

function chargeNode(context: HtmlContext): void {
  const budget = context.nodeBudget
  if (budget !== undefined && ++budget.count > budget.limit) throw new ImportLimitError()
}

function elementInline(node: Html.Element, context: HtmlContext): Inline[] {
  const own = carveInline(node, context)
  if (own !== undefined) return own
  const kept = treated(node, context) ?? leafInline(node, context)
  if (kept !== undefined) return kept
  const children = inlineChildren(node, context)
  const formatted = formatInline(node, children, context)
  if (formatted !== undefined) return formatted
  switch (node.tagName) {
    case 'a': return htmlLink(node, children, context)
    case 'abbr': return htmlAbbreviation(node, children, context)
    case 'time': case 'kbd': return [semanticSpan(node, children, context)]
    default: return [{ type: 'span', children, ...attrs(context, node) }]
  }
}

function htmlBreak(node: Html.Element, context: HtmlContext): Inline {
  const hardBreak: Inline = { type: 'hard_break', ...attrs(context, node) }
  BREAK_SOURCES.set(hardBreak, node)
  return hardBreak
}

/** The elements whose children are not read as inline content (C2-M-048, C2-M-049). */
function leafInline(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  switch (node.tagName) {
    case 'br': return [htmlBreak(node, context)]
    case 'img': return htmlImage(node, context)
    case 'math': return htmlMath(node, context)
    case 'ruby': return htmlRuby(node, context)
    case 'code': return [{ type: 'code', value: codeValue(node, context), ...attrs(context, node) }]
    default: return undefined
  }
}

const NEEDS_CONTENT: ReadonlySet<string> = new Set(['emphasis', 'strong', 'strike', 'delete', 'insert', 'highlight', 'underline',
  'subscript', 'superscript', 'span'])

/** The nodes whose content is their value, which Carve cannot spell empty (C2-W-077, C2-W-116). */
const NEEDS_VALUE: ReadonlySet<string> = new Set(['code', 'math', 'raw_inline', 'critic_comment'])

function isEmpty(item: Inline): boolean {
  if (NEEDS_VALUE.has(item.type)) return 'value' in item && item.value === ''
  return NEEDS_CONTENT.has(item.type) && 'children' in item && item.children.length === 0
}

/**
 * C2-M-069: an inline node that needs content and has none is dropped. An attributed span and a link with a destination
 * have empty source spellings, so neither needs content. A drop that loses an attribute is reported.
 */
function nonEmpty(nodes: Inline[], node: Html.Element, context: HtmlContext): Inline[] {
  return nodes.filter(item => {
    if (!isEmpty(item)) return true
    const kept = ('attrs' in item && item.attrs !== undefined) || item.lang !== undefined || item.dir !== undefined
    if (item.type === 'span' && (kept || item.lang !== undefined || item.dir !== undefined)) return true
    if (kept) report(context, node, 'import-structure-repaired', `Empty HTML ${node.tagName} with attributes dropped`)
    return false
  })
}

/** The elements a 0.2 render writes for a node of its own, read before the generic mapping. */
function carveInline(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  if (node.tagName === 'a') return footnoteInline(node, context) ?? anchorCarrier(node, context)
  if (node.tagName === 'span') return spanCarrier(node, context) ?? classedSpan(node, context)
  if (node.tagName === 'sup') return noteSup(node, context)
  return undefined
}

/** C2-M-062: a `<sup>` that only holds a note reference, or whose first class is `footnote-ref`, is that reference alone. */
function noteSup(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  if (isAuthoredMarkup(node)) return undefined
  const nodes = content(node)
  const only = nodes.length === 1 ? nodes[0] : undefined
  if (only !== undefined && isNoteRef(only)) return footnoteInline(only, context)
  if (classList(node)[0] !== 'footnote-ref') return undefined
  const anchor = elements(node).find(child => child.tagName === 'a')
  if (anchor === undefined) return undefined
  return isNoteRef(anchor) ? footnoteInline(anchor, context)
    : [{ type: 'footnote_ref', key: footnoteKey(attr(anchor, 'href') ?? ''), namespace: 'footnote' }]
}

export function footnoteKey(fragment: string): string {
  const hash = fragment.startsWith('#') ? fragment.slice(1) : fragment
  for (const prefix of ['user-content-fn-', 'fn-', 'fn']) if (hash.startsWith(prefix)) return hash.slice(prefix.length)
  return hash
}

/** C2-H-088: a note reference; C2-H-114: its key or, on the note, the inline footnote it stands for. */
function footnoteInline(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  // C2-M-063: a backlink is dropped without a report.
  if (isBacklink(node)) return []
  if (!isNoteRef(node)) return undefined
  if (droppedMark(node, context)) return []
  const href = attr(node, 'href') ?? ''
  const note = context.notes.get(href.startsWith('#') ? href.slice(1) : href)
  // C2-M-062: naming no note, with no fragment or one that is empty once the prefixes are cut, it is a link.
  const hash = href.indexOf('#')
  if (note === undefined && (hash < 0 || footnoteKey(href.slice(hash + 1)) === '')) return undefined
  const label = attr(node, 'data-carve-footnote-label')
  const generated = isGeneratedRefId(attr(node, 'id'), href, plain(node))
  const mapped = attrs(context, node, [...(generated ? ['id'] : []), 'href', 'role', 'data-footnote-ref'])
  if (note?.inline === true && label === undefined) {
    return [{ type: 'inline_footnote', children: noteInline(note.item, context), ...mapped }]
  }
  return [{ type: 'footnote_ref', key: noteKey(node, label, note, href, context), namespace: 'footnote', ...mapped }]
}

/** C2-H-186: why the `data-carve-footnote-label` of a reference is not read, or undefined when it is. */
function labelFault(node: Html.Element, label: string, note: NoteEntry | undefined): string | undefined {
  if (label === '' || foldLabel(label) !== label) return 'the key is not folded'
  if (has(node, 'data-carve-xref')) return 'the reference is also a cross-reference'
  return note !== undefined && note.label !== label ? 'it does not name the note it links to' : undefined
}

/** C2-H-186: the key a reference carries, where its note agrees with it. */
function noteKey(node: Html.Element, label: string | undefined, note: NoteEntry | undefined, href: string, context: HtmlContext): string {
  if (has(node, 'data-carve-xref')) ignoredCarrier(context, node, 'data-carve-xref', 'the element is a footnote reference')
  const fault = label === undefined ? undefined : labelFault(node, label, note)
  if (label !== undefined && fault === undefined) return label
  if (fault !== undefined) ignoredCarrier(context, node, 'data-carve-footnote-label', fault)
  return note?.label ?? footnoteKey(href)
}

/**
 * C2-H-088, C2-H-202: the id a render gives the Nth reference to note K is `fnrefK`, then `fnrefK-N`, each with a
 * suffix `-2`, `-3` when taken; K is the number the reference shows or the one its `#fnK` names. Any other id was authored.
 */
function isGeneratedRefId(id: string | undefined, href: string, shown: string): boolean {
  if (id === undefined || !href.startsWith('#fn')) return true
  return [`fnref${href.slice(3)}`, `fnref${shown}`].some(stem => id === stem || suffixed(id, stem))
}

function suffixed(id: string, stem: string): boolean {
  if (!id.startsWith(`${stem}-`)) return false
  return id.slice(stem.length + 1).split('-').every(part => String(Number(part)) === part && Number(part) > 1)
}

/** C2-H-090: the body of an inline footnote is one paragraph. */
function noteInline(item: Html.Element, context: HtmlContext): Inline[] {
  const first = elements(item).find(child => child.tagName === 'p')
  if (first === undefined) return []
  // The note has lines of its own, also in a line block.
  const splitLines = context.splitLines === true
  context.splitLines = false
  const children = inlineChildren(first, context)
  context.splitLines = splitLines
  return children
}

const LINK_FORMS = ['data-carve-ref', 'data-carve-autolink', 'data-carve-xref']

/** C2-H-185: a reference, an autolink and a cross-reference exclude each other, so two of them are both ignored. */
export function linkForms(node: Html.Element): string[] {
  return LINK_FORMS.filter(name => has(node, name))
}

function anchorCarrier(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const forms = linkForms(node)
  if (forms.length > 1) {
    for (const name of forms.filter(form => form !== 'data-carve-ref')) ignoredCarrier(context, node, name, 'the link has one form')
    return undefined
  }
  if (forms[0] === 'data-carve-autolink') return autolink(node, context)
  if (forms[0] === 'data-carve-xref') return xref(node, context)
  return undefined
}

function autolink(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const href = attr(node, 'href')
  if (href === undefined || elements(node).length > 0) {
    ignoredCarrier(context, node, 'data-carve-autolink', 'an autolink is a destination and its text')
    return undefined
  }
  if (/[\t\n\r ]/u.test(href)) {
    ignoredCarrier(context, node, 'data-carve-autolink', 'an autolink holds no whitespace')
    return undefined
  }
  const label = plain(node)
  return [{ type: 'autolink', href, ...(label !== href ? { text: label } : {}), ...attrs(context, node, ['href']) }]
}

/** C2-H-096: the text of a cross-reference is generated, so only its target reads back. */
function xref(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const href = attr(node, 'href') ?? ''
  const key = href.slice(1)
  // C2-I-096: a cross-reference id holds no `>`, space or line break.
  if (!href.startsWith('#') || key === '' || key.includes('>') || key.includes(' ') || key.includes('\n')) {
    ignoredCarrier(context, node, 'data-carve-xref', 'the target is no cross-reference id')
    return undefined
  }
  return [{ type: 'xref', key: href.slice(1), namespace: 'heading', href, ...attrs(context, node, ['href']) }]
}

function spanCarrier(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const raw = attr(node, 'data-carve-raw')
  if (raw !== undefined) return rawSpan(node, raw, context)
  if (has(node, 'data-carve-caption-number')) return captionNumber(node, context)
  return undefined
}

function inCaption(node: Html.Element): boolean {
  for (let parent = node.parentNode; parent !== null; parent = 'parentNode' in parent ? parent.parentNode : null) {
    if (parent.nodeName === 'figcaption' || parent.nodeName === 'caption') return true
  }
  return false
}

/** C2-H-186: a caption number mark in place of the span; resolution numbers it again, so its digits are not read. */
function captionNumber(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  if (inCaption(node) && node.attrs.length === 1 && content(node).every(isText)) return [{ type: 'caption_number' }]
  ignoredCarrier(context, node, 'data-carve-caption-number', 'the mark stands outside a caption, holds an element or has attributes')
  return undefined
}

/** C2-H-051, C2-H-186: a raw span. Its content is never read as structure, so a carrier inside it is text. */
function rawSpan(node: Html.Element, format: string, context: HtmlContext): Inline[] | undefined {
  if (!isRawSpan(node)) {
    ignoredCarrier(context, node, 'data-carve-raw', isRawFormat(format) ? 'the span holds an element or has attributes'
      : 'the value is no raw format name')
    return undefined
  }
  return keepsRaw(node, context) ? [{ type: 'raw_inline', format, value: plain(node) }] : []
}

const MATH_CLASSES = ['math', 'inline', 'display']

// C2-M-044, C2-H-210: the revision keys a render writes as data attributes.
const COMMENT_KEYS = { 'data-author': 'author', 'data-datetime': 'datetime' }
const REVISION_KEYS = { 'data-author': 'author' }

/** The spans whose classes a 0.2 render gives the node it writes (C2-H-076, C2-H-100, C2-H-102). */
function classedSpan(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const classes = classList(node)
  const first = classes[0]
  if (first === 'math' && (classes[1] === 'inline' || classes[1] === 'display')) return mathSpan(node, classes[1], context)
  if (first === 'critic-comment') {
    return [{ type: 'critic_comment', value: plain(node), ...renamedKeys(withoutClasses(attrs(context, node), [first]), COMMENT_KEYS) }]
  }
  if (first === 'comment-start') return rangedComment(node, context)
  if (first === 'comment-end' && isRangeEnd(node, context)) return []
  if (first === 'mention' || first === 'tag') return socialSpan(node, first, context)
  // C2-M-035 row `ext`, C2-I-094: NAME is an inline extension name, which has the shape of a key.
  if (first?.startsWith('ext-') === true && isKey(first.slice(4))) {
    return [{ type: 'inline_extension', name: first.slice(4), children: inlineChildren(node, context),
      ...withoutClasses(attrs(context, node), [first]) }]
  }
  return undefined
}

/** C2-H-102: a formula between the delimiters of its display. */
function mathSpan(node: Html.Element, display: string, context: HtmlContext): Inline[] | undefined {
  const value = plain(node)
  const [open, close] = display === 'display' ? ['\\[', '\\]'] : ['\\(', '\\)']
  if (!value.startsWith(open) || !value.endsWith(close) || value.length < 4) return undefined
  const mapped = withoutKeys(withoutClasses(attrs(context, node), MATH_CLASSES), ['role'])
  return [{ type: 'math', display: display === 'display', value: mathValue(value.slice(2, -2), node, context), ...mapped }]
}

/** C2-M-117: a line edge of a math value keeps only the whitespace a parse keeps there (C2-I-002). */
function mathValue(value: string, node: Html.Element, context: HtmlContext): string {
  const trimmed = lineEdges(value)
  if (trimmed !== value) report(context, node, 'import-whitespace-normalized', 'Whitespace at a line edge of a math value removed')
  return trimmed
}

/** C2-H-100: an inert mention or tag, its name behind its sigil. */
function socialSpan(node: Html.Element, kind: 'mention' | 'tag', context: HtmlContext): Inline[] | undefined {
  const strong = elements(node)
  const name = plain(node)
  const sigil = kind === 'mention' ? '@' : '#'
  if (strong.length !== 1 || strong[0]?.tagName !== 'strong' || !name.startsWith(sigil) || name.length === 1) return undefined
  const mapped = withoutClasses(attrs(context, node), [kind])
  if (kind === 'tag') return [{ type: 'tag', name: name.slice(1), ...mapped }]
  return [{ type: 'mention', target: name.slice(1), kind: 'user', ...mapped }]
}

/** C2-H-098, C2-H-075: an `abbr` is the abbreviation a template defines, or a span with the key `abbr`. */
function htmlAbbreviation(node: Html.Element, children: Inline[], context: HtmlContext): Inline[] {
  const expansion = attr(node, 'title')
  const key = plain(node)
  const definition = context.abbreviations.get(key)
  if (definition !== undefined && definition.expansion === expansion && elements(node).length === 0) {
    return [{ type: 'abbreviation', key, namespace: 'abbr', expansion, ...attrs(context, node, ['title']) }]
  }
  return [semanticSpan(node, children, context)]
}

const SEMANTIC_TARGETS: Readonly<Record<string, string | undefined>> = { abbr: 'title', time: 'datetime', kbd: undefined }

/** C2-H-075: the span whose key named the element; the key takes the value of the attribute the element derived from it. */
function semanticSpan(node: Html.Element, children: Inline[], context: HtmlContext): Inline {
  const target = SEMANTIC_TARGETS[node.tagName]
  const value = target === undefined ? '' : oneLine(context, node, target, attr(node, target) ?? '')
  // C2-M-047: an authored attribute named like the key stays, in upper case, apart from the key (C2-A-035).
  const mapped = renamedKeys(attrs(context, node, target === undefined ? [] : [target]), { [node.tagName]: node.tagName.toUpperCase() })
  const keyValues: [string, string][] = [[node.tagName, value], ...mapped.attrs?.keyValues ?? []]
  return { type: 'span', children, ...mapped, attrs: { ...mapped.attrs, keyValues } }
}

function htmlMath(node: Html.Element, context: HtmlContext): Inline[] {
  const annotation = elements(node).flatMap(child => elements(child)).find(child => child.tagName === 'annotation' &&
    ['application/x-tex', 'text/x-tex', 'LaTeX'].includes(attr(child, 'encoding') ?? ''))
  const source = annotation ? plain(annotation) : attr(node, 'alttext')
  if (source !== undefined) return [{ type: 'math', display: attr(node, 'display') === 'block', value: mathValue(source, node, context) }]
  report(context, node, 'import-element-mapped', 'MathML without a TeX source read as its text')
  return normalizeBreaks(coalesceWithSources(mathText(node)), node, context)
}

/** Read MathML's fallback text with the same break and source rules as ordinary inline HTML text. */
function mathText(node: Html.ChildNode): Inline[] {
  if (isText(node)) return sourced(textNodes(node.value), node)
  return isElement(node) ? content(node).flatMap(mathText) : []
}

function rubyBase(node: Html.ChildNode, context: HtmlContext): Inline[] {
  if (!isElement(node)) return inline(node, context)
  if (node.tagName === 'rb') return inlineChildren(node, context)
  // The parentheses are fallback text that every render writes again (C2-H-197: one reading in every document).
  return node.tagName === 'rp' ? [] : inline(node, context)
}

function htmlRuby(node: Html.Element, context: HtmlContext): Inline[] {
  const pairs: RubyPairNode[] = []
  let base: Inline[] = []
  for (const child of content(node)) {
    if (isElement(child) && child.tagName === 'rt') {
      pairs.push({ type: 'ruby_pair', base: coalesce(base), annotation: inlineChildren(child, context) })
      base = []
    } else append(base, rubyBase(child, context))
  }
  if (base.length) report(context, node, 'import-structure-repaired', 'Ruby base without annotation read as text')
  const ruby: Inline = { type: 'ruby', pairs, ...attrs(context, node) }
  return pairs.length ? [ruby, ...base] : base
}

const UNSPELLABLE_KEY = 'no label spells the key'

/** Whether a bracket of `key` has no backslash before it; a backslash stays in the key (C2-I-079). */
function holdsBracket(key: string, bracket: RegExp): boolean {
  return bracket.test(key) && bracket.test(key.replace(/\\[^]/gu, ''))
}

/** C2-I-077: `%%` after a space starts a comment, also in a label. */
export function holdsComment(key: string): boolean { return /[ \u00A0]%%/u.test(key) }

/** C2-I-076: an unescaped `]` ends the label of a full reference. */
export function unspellableKey(key: string): boolean { return holdsBracket(key, /\]/u) || holdsComment(key) }

/** C2-B-083: no definition label holds an unescaped bracket. */
function undefinableKey(key: string | undefined): boolean { return key !== undefined && holdsBracket(key, /[[\]]/u) }

/**
 * C2-I-072: the text of a collapsed reference spells its key, with the brackets in it; a heading may resolve it (C2-H-198).
 * C2-I-074: alt text is not parsed, so no comment starts in it.
 */
function spelledByText(node: Html.Element, key: string, label: Inline[] | string | undefined): boolean {
  if (node.tagName === 'img' && !holdsBracket(key, /\]/u)) return altSpells(node, key)
  return has(node, 'data-carve-ref-collapsed') && !has(node, 'data-carve-ref-shortcut') &&
    !holdsComment(key) && !blankLabel(label)
}

function altSpells(node: Html.Element, key: string): boolean {
  return has(node, 'data-carve-ref-collapsed') !== has(node, 'data-carve-ref-shortcut') && foldLabel(attr(node, 'alt') ?? '') === key
}

/** Whether no label spells `key` where `node` stands. */
function unspelledLabel(node: Html.Element, key: string, label: Inline[] | string | undefined): boolean {
  return (unspellableKey(key) && !spelledByText(node, key, label)) || splitsCell(node, key)
}

/** C2-B-169: in a table cell a backslash before `|` escapes the pipe, so none can stay in the key there. */
function splitsCell(node: Html.Element, key: string): boolean {
  return /(?<!\\)(?:\\\\)*\\\|/u.test(key) && inCell(node)
}

function inCell(node: Html.Element): boolean {
  let parent = node.parentNode
  while (parent !== null && 'tagName' in parent && parent.tagName !== 'td' && parent.tagName !== 'th') parent = parent.parentNode
  return parent !== null && 'tagName' in parent
}

/** Why the reference carriers of `node` are not read, or undefined when they are well formed. */
function referenceFault(node: Html.Element, key: string | undefined, collapsed: boolean, label: Inline[] | string | undefined,
  context: HtmlContext): [string, string] | undefined {
  if (key === undefined) return [collapsed ? 'data-carve-ref-collapsed' : 'data-carve-ref-shortcut', 'there is no reference key']
  if (key === '' || foldLabel(key) !== key) return ['data-carve-ref', 'the key is not folded']
  if (linkForms(node).length > 1) return ['data-carve-ref', 'the link has one form']
  if (unspelledLabel(node, key, label)) return ['data-carve-ref', UNSPELLABLE_KEY]
  return definesNothing(node, key, context) ? ['data-carve-ref', 'a definition needs a destination'] : undefined
}

/** C2-B-083: the first element of a key gives its definition (C2-H-191), and no definition has an empty destination. */
function definesNothing(node: Html.Element, key: string, context: HtmlContext): boolean {
  const url = attr(node, node.tagName === 'img' ? 'src' : 'href')
  return url !== undefined && !context.definitions.has(key) && spelledUrl(url) === ''
}

/** C2-H-185: the collapsed and the shortcut form contradict each other, so both are ignored. */
function referenceForm(node: Html.Element, collapsed: boolean, shortcut: boolean, context: HtmlContext): 'full' | 'collapsed' | 'shortcut' {
  if (!collapsed || !shortcut) return collapsed ? 'collapsed' : shortcut ? 'shortcut' : 'full'
  for (const name of ['data-carve-ref-collapsed', 'data-carve-ref-shortcut']) {
    ignoredCarrier(context, node, name, 'a reference has one form')
  }
  return 'full'
}

const BLANK_LABEL = /^[ \t\n]*$/

/** C2-I-072, C2-I-079: a text that folds to an empty key spells no collapsed or shortcut label. */
function blankLabel(label: Inline[] | string | undefined): boolean {
  if (label === undefined || typeof label === 'string') return BLANK_LABEL.test(label ?? '')
  return label.every(child => child.type === 'soft_break' || (child.type === 'text' && BLANK_LABEL.test(child.value)))
}

/** C2-H-186: the form carrier of a reference whose text has no spelling as its label is ignored. */
function spelledForm(node: Html.Element, form: 'full' | 'collapsed' | 'shortcut', label: Inline[] | string | undefined,
  context: HtmlContext): 'full' | 'collapsed' | 'shortcut' {
  if (form === 'full' || !blankLabel(label)) return form
  ignoredCarrier(context, node, `data-carve-ref-${form}`, `an empty text spells no ${form} reference`)
  return 'full'
}

/** C2-H-114, C2-H-117: the key and form of a reference. A malformed or contradicted carrier is not read. */
function reference(node: Html.Element, context: HtmlContext, label: Inline[] | string | undefined):
  { key: string, refForm: 'full' | 'collapsed' | 'shortcut' } | undefined {
  const key = attr(node, 'data-carve-ref')
  const collapsed = has(node, 'data-carve-ref-collapsed')
  const shortcut = has(node, 'data-carve-ref-shortcut')
  if (key === undefined && !collapsed && !shortcut) return undefined
  const fault = referenceFault(node, key, collapsed, label, context)
  if (fault !== undefined || key === undefined) {
    if (fault !== undefined) ignoredCarrier(context, node, fault[0], fault[1])
    return undefined
  }
  return { key, refForm: spelledForm(node, referenceForm(node, collapsed, shortcut, context), label, context) }
}

/** C2-M-050: the title of a link or an image, which stands on one line (C2-I-069). */
function linkTitle(node: Html.Element, context: HtmlContext): string | undefined {
  const title = attr(node, 'title')
  return title === undefined ? undefined : oneLine(context, node, 'title', title)
}

/**
 * C2-H-019, C2-H-191: a definition renders nothing, so the first reference of each key gives it back. Whether a key
 * that links `#ID` needs one is decided on the imported tree (C2-H-198, `rebuiltDefinitions`).
 */
function define(context: HtmlContext, key: string, href: string | undefined, node: Html.Element): void {
  if (href === undefined || context.definitions.has(key)) return
  if (node.tagName === 'a' && href.startsWith('#')) context.anchorKeys.add(key)
  const tooltip = linkTitle(node, context)
  context.definitions.set(key, { type: 'link_reference_definition', key, namespace: 'link', href,
    ...(tooltip !== undefined ? { tooltip } : {}) })
}

/** C2-H-192: a later element of a key resolves through the definition, so its own destination is not read. */
function resolvedUrl(context: HtmlContext, key: string | undefined, url: string | undefined): string | undefined {
  return key === undefined || url === undefined ? url : context.definitions.get(key)?.href ?? url
}

/** The element of each link or image whose collapsed or shortcut form `readsBack` still has to test. */
const REFERENCE_FORMS = new WeakMap<object, Html.Element>()

/** The element of each link or image whose key fits no definition label. */
const BRACKET_KEYS = new WeakMap<object, Html.Element>()

function formed<T extends Inline>(nodes: T[], element: Html.Element, context: HtmlContext): T[] {
  for (const node of nodes) {
    if ((node.type === 'link' || node.type === 'image') && undefinableKey(node.key)) BRACKET_KEYS.set(node, element)
    if (!('refForm' in node) || node.refForm === 'full') continue
    REFERENCE_FORMS.set(node, element)
    context.referenceForms = true
  }
  return nodes
}

function isLoneParagraph(parent: object | undefined): parent is { role?: string } {
  if (parent === undefined || Reflect.get(parent, 'type') !== 'paragraph' || Reflect.get(parent, 'role') !== undefined) return false
  const children: unknown = Reflect.get(parent, 'children')
  return Array.isArray(children) && children.length === 1
}

const PLAIN_LABEL = /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u

type Reference = Extract<Inline, { type: 'link' | 'image' }>
interface FormCandidate { node: Reference, element: Html.Element, parent: object | undefined }

/** Safe bare text has no punctuation that needs escaping inside a reference label. */
function exactText(children: Inline[]): string | undefined {
  const child = children.length === 1 ? children[0] : undefined
  return child?.type === 'text' && PLAIN_LABEL.test(child.value) ? child.value : undefined
}

/** A single simple inline has an exact spelling inside a reference label without writer repair. */
function exactLabel(children: Inline[]): string | undefined {
  const bare = exactText(children)
  if (bare !== undefined) return bare
  const child = children.length === 1 ? children[0] : undefined
  if (child?.type !== 'strong' && child?.type !== 'emphasis') return undefined
  if (child.attrs !== undefined || child.lang !== undefined || child.dir !== undefined) return undefined
  const inner = exactText(child.children)
  if (inner === undefined) return undefined
  const mark = child.type === 'strong' ? '*' : '/'
  return `${mark}${inner}${mark}`
}

/** Exact safe spellings fold to their key; a shortcut also needs a written definition. */
function plainSpelling(node: Reference, defined: ReadonlySet<string>): boolean {
  if (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined || node.data !== undefined) return false
  if (node.refForm === 'shortcut' && !defined.has(node.key ?? '')) return false
  const label = node.type === 'image' ? node.alt : exactLabel(node.children)
  return label !== undefined && (node.type !== 'image' || PLAIN_LABEL.test(label)) &&
    (label === node.key || foldLabel(label) === node.key)
}

function probeOf(node: Reference): Inline {
  return { ...node }
}

function readAs(block: DocumentNode['children'][number] | undefined, node: Reference): boolean {
  // The text before it keeps a lone image from reading as a block image.
  const read = block?.type === 'paragraph' && block.children.length === 2 ? block.children[1] : undefined
  return read?.type === node.type && read.key === node.key && read.refForm === node.refForm
}

/**
 * Whether the writer's spelling of each reference in its form parses back to a reference of that form with its key.
 * One probe document holds a paragraph per reference and a definition for every key the document resolves, since a
 * shortcut reads as a reference only beside one (C2-I-072); writing and parsing it once keeps the test linear.
 */
function readBack(nodes: Reference[], defined: ReadonlySet<string>): boolean[] {
  const definitions = [...defined].map(key => ({ type: 'link_reference_definition' as const, key, namespace: 'link' as const, href: '/' }))
  try {
    const written = writeWithDiagnostics({ type: 'document', astVersion: '2.0', children: [
      ...nodes.map((node): Block => ({ type: 'paragraph', children: [{ type: 'text', value: 'a ' }, probeOf(node)] })), ...definitions] })
    const lost = new Set<number>()
    for (const entry of written.diagnostics) {
      if (!writerHasLoss([entry])) continue
      const index = Number(entry.path?.split('/')[2])
      if (!Number.isInteger(index)) throw new Error('loss outside a probe')
      lost.add(index)
    }
    const blocks = parse(written.source).children
    if (blocks.length !== nodes.length + definitions.length) throw new Error('probe blocks merged')
    return nodes.map((node, index) => !lost.has(index) && readAs(blocks[index], node))
  } catch {
    return nodes.length === 1 ? [false] : nodes.flatMap(node => readBack([node], defined))
  }
}

/** The collapsed and shortcut references among `nodes` whose written form does not read back with its key. */
export function unspelledReferences(nodes: readonly Reference[], defined: ReadonlySet<string>): Reference[] {
  const tested = nodes.filter(node => !plainSpelling(node, defined))
  if (tested.length === 0) return []
  const spelled = readBack(tested, defined)
  return tested.filter((_, index) => spelled[index] !== true)
}

function collectReferences(value: unknown, elements: WeakMap<object, Html.Element>, found: FormCandidate[], parent?: object): void {
  if (Array.isArray(value)) {
    for (const item of value) collectReferences(item, elements, found, parent)
    return
  }
  if (typeof value !== 'object' || value === null) return
  const element = elements.get(value)
  if (element !== undefined) found.push({ node: value as Reference, element, parent })
  for (const field of Object.values(value)) if (typeof field === 'object') collectReferences(field, elements, found, value)
}

/** C2-H-020: a shortcut image alone in a paragraph cannot spell a block image (C2-B-197), another form is one. */
function promoteImage(node: Reference, parent: object | undefined): void {
  if (node.type === 'image' && node.refForm === 'shortcut' && isLoneParagraph(parent) &&
    isBlockImage([{ ...node, refForm: 'full' }])) parent.role = 'image'
}

/** C2-H-185: the carrier of `node` is ignored after all, so it is an inline link or image with its own destination. */
function makeInline({ node, element, parent }: FormCandidate, reported: Set<Html.Element>, context: HtmlContext): void {
  if (!reported.has(element)) ignoredCarrier(context, element, 'data-carve-ref', UNSPELLABLE_KEY)
  reported.add(element)
  promoteImage(node, parent)
  REFERENCE_FORMS.delete(node)
  delete node.key
  delete node.namespace
  delete node.refForm
  if (node.type === 'link' && node.href !== undefined) node.href = spelledUrl(attr(element, 'href') ?? node.href)
  if (node.type === 'image' && node.src !== undefined) node.src = spelledUrl(attr(element, 'src') ?? node.src)
  const title = linkTitle(element, context)
  if (title === undefined) return
  if (node.type === 'image' || node.href !== undefined) node.tooltip = title
  else node.attrs = { ...node.attrs, keyValues: [...node.attrs?.keyValues ?? [], ['title', title]] }
}

/** C2-M-051: the fallback of a denied image; its first reading reported the losses. */
function deniedAgain(node: Html.Element, context: HtmlContext): Inline[] {
  const reported = context.diagnostics.length
  const long = attr(node, 'longdesc')
  const fallback = deniedImage(node, context, long !== undefined && safeUrl(context, node.tagName, long) !== undefined)
  context.diagnostics.length = reported
  return fallback
}

/** A denied reference image no longer gives its paragraph the shape of a block image. */
function repairFallbackImageParent(parent: object): void {
  if (!('type' in parent) || parent.type !== 'paragraph' || !('role' in parent) || parent.role !== 'image') return
  const paragraph = parent as ParagraphNode
  if (isBlockImage(paragraph.children)) return
  if (paragraph.caption !== undefined) {
    Object.assign(paragraph, { type: 'figure_group', children: [{ type: 'paragraph', children: paragraph.children }] })
  }
  delete paragraph.role
}

/** C2-M-050, C2-M-051: without its carrier, a link with no destination is its content and a denied image is its alt text. */
function unwrapDestinationless(inlined: FormCandidate[], context: HtmlContext): void {
  const unwrapped = new Map<unknown, Html.Element>()
  const parents = new Set<object>()
  for (const { node, element, parent } of inlined) {
    if (parent === undefined || (node.type === 'link' ? node.href !== undefined : node.src !== undefined || !has(element, 'src'))) continue
    unwrapped.set(node, element)
    parents.add(parent)
  }
  // A nested link unwraps before the one around it.
  for (const parent of [...parents].reverse()) {
    for (const [field, value] of Object.entries(parent) as [string, unknown][]) {
      if (!Array.isArray(value) || !value.some(item => unwrapped.has(item))) continue
      Reflect.set(parent, field, coalesce((value as Inline[]).flatMap((item) => {
        const element = unwrapped.get(item)
        return element === undefined ? [item] : item.type === 'image' ? deniedAgain(element, context) : withDestination(item)
      })))
      repairFallbackImageParent(parent)
    }
  }
}

/**
 * C2-H-185: a reference whose key needs a definition that no label spells is inline. Run on the finished tree, since a
 * key that finds a heading needs none (C2-H-198). Returns the definitions that stay.
 */
export function inlineBracketKeys(children: readonly unknown[], definitions: LinkReferenceDefinitionNode[],
  context: HtmlContext): LinkReferenceDefinitionNode[] {
  const keys = new Set(definitions.map(definition => definition.key).filter(undefinableKey))
  if (keys.size === 0) return definitions
  const found: FormCandidate[] = []
  collectReferences(children, BRACKET_KEYS, found)
  const reported = new Set<Html.Element>()
  const inlined = found.filter(({ node }) => keys.has(node.key ?? ''))
  for (const candidate of inlined) makeInline(candidate, reported, context)
  unwrapDestinationless(inlined, context)
  return definitions.filter(definition => !keys.has(definition.key))
}

/**
 * C2-H-186: a collapsed or shortcut form carrier is ignored when the writer's spelling of that form, read back,
 * gives another key or no reference; the reference stays as a full one. Run on the finished tree, so the test sees what
 * is written; `defined` holds the keys of the definitions the document writes.
 */
export function spellReferenceForms(children: readonly unknown[], context: HtmlContext, defined: ReadonlySet<string>): void {
  if (context.referenceForms !== true) return
  const found: FormCandidate[] = []
  collectReferences(children, REFERENCE_FORMS, found)
  const tested = found.filter(candidate => !plainSpelling(candidate.node, defined))
  if (tested.length === 0) return
  const spelled = readBack(tested.map(candidate => candidate.node), defined)
  // A reference split at the line ends of a stanza is one element.
  const reported = new Set<Html.Element>()
  const inlined: FormCandidate[] = []
  tested.forEach((candidate, index) => {
    const { node, element, parent } = candidate
    if (spelled[index] === true) return
    if (unspellableKey(node.key ?? '')) {
      makeInline(candidate, reported, context)
      inlined.push(candidate)
      return
    }
    if (!reported.has(element)) {
      ignoredCarrier(context, element, `data-carve-ref-${node.refForm}`, `the text does not spell the key as a ${node.refForm} reference`)
    }
    reported.add(element)
    promoteImage(node, parent)
    node.refForm = 'full'
  })
  unwrapDestinationless(inlined, context)
}

function htmlLink(node: Html.Element, children: Inline[], context: HtmlContext): Inline[] {
  const href = attr(node, 'href')
  const url = href === undefined ? undefined : safeUrl(context, node.tagName, href, ...at(node))
  const ref = reference(node, context, children)
  // C2-H-198: a heading id can hold whitespace, so `#ID` stays as written until `rebuiltDefinitions` has looked it up.
  const own = ref !== undefined && href?.startsWith('#') === true ? href : url
  if (ref !== undefined) define(context, ref.key, own, node)
  const safe = resolvedUrl(context, ref?.key, own)
  // C2-M-051: a link that falls back to a span keeps its `title` as an attribute of the span.
  const span = safe === undefined && ref === undefined
  // C2-H-141: the title of a reference is that of its definition, which HTML does not keep apart.
  const tooltip = ref === undefined && !span ? linkTitle(node, context) : undefined
  return formed(withDestination({ type: 'link', children, ...(safe !== undefined ? { href: safe } : {}),
    ...(tooltip !== undefined ? { tooltip } : {}), ...(ref ? { key: ref.key, namespace: 'link' as const, refForm: ref.refForm } : {}),
    ...attrs(context, node, span ? ['href'] : ['href', 'title']) }), node, context)
}

export function htmlImage(node: Html.Element, context: HtmlContext): Inline[] {
  const src = attr(node, 'src')
  const own = src === undefined ? undefined : safeUrl(context, node.tagName, src, ...at(node))
  const long = attr(node, 'longdesc')
  const longSafe = long === undefined ? undefined : safeUrl(context, node.tagName, long, ...at(node))
  const ref = reference(node, context, attr(node, 'alt'))
  if (ref !== undefined) define(context, ref.key, own, node)
  const safe = resolvedUrl(context, ref?.key, own)
  // C2-M-050: an absent `src` keeps the image; only a denied one falls back to its alt text (C2-M-051).
  if (src !== undefined && safe === undefined && ref === undefined) return deniedImage(node, context, longSafe !== undefined)
  const longDescription = longSafe !== undefined ? [paragraph([{ type: 'link' as const, href: longSafe,
    children: [text(longSafe)] }])] : undefined
  const tooltip = ref === undefined ? linkTitle(node, context) : undefined
  return formed([{ type: 'image', ...(safe !== undefined ? { src: safe } : {}), ...spelledAlt(node, context),
    ...(tooltip !== undefined ? { tooltip } : {}), ...(ref ? { key: ref.key, namespace: 'link' as const, refForm: ref.refForm } : {}),
    ...(longDescription ? { longDescription } : {}), ...attrs(context, node, ['src', 'alt', 'title', 'longdesc']) }], node, context)
}

/** C2-M-050, C2-A-115: an empty alt is decorative, a missing one leaves the alt text unknown. */
function imageAlt(node: Html.Element): { decorative: true } | { alt: string } | Record<string, never> {
  const alt = attr(node, 'alt')
  return alt === '' ? { decorative: true } : alt !== undefined ? { alt } : {}
}

/** C2-M-050: the alt text as a parse reads its lines. */
function spelledAlt(node: Html.Element, context: HtmlContext): ReturnType<typeof imageAlt> {
  const read = imageAlt(node)
  if (!('alt' in read)) return read
  const alt = altLines(read.alt)
  if (alt !== read.alt) report(context, node, 'import-whitespace-normalized', 'Whitespace around a line ending of an alt text removed')
  return { alt }
}

/** C2-M-051: the span of a denied image keeps its `title` and an allowed `longdesc` as attributes. */
function deniedImage(node: Html.Element, context: HtmlContext, longAllowed: boolean): Inline[] {
  const dropped = longAllowed ? ['src', 'alt'] : ['src', 'alt', 'longdesc']
  const fallback = withDestination({ type: 'image', ...imageAlt(node), ...attrs(context, node, dropped) })
  for (const child of fallback) {
    if (child.type !== 'span') continue
    child.children = normalizeBreaks(child.children, node, context)
    FALLBACK_SPANS.add(child)
  }
  return fallback
}

function formatInline(node: Html.Element, children: Inline[], context: HtmlContext): Inline[] | undefined {
  const mapped = (): ReturnType<typeof attrs> => attrs(context, node)
  switch (node.tagName) {
    case 'em': case 'i': return [{ type: 'emphasis', children, ...mapped() }]
    case 'strong': case 'b': return [{ type: 'strong', children, ...mapped() }]
    case 's': case 'strike': return [{ type: 'strike', children, ...mapped() }]
    case 'del': return [{ type: 'delete', children, ...renamedKeys(mapped(), REVISION_KEYS) }]
    case 'ins': return [{ type: 'insert', children, ...renamedKeys(mapped(), REVISION_KEYS) }]
    case 'mark': return [{ type: 'highlight', children, ...mapped() }]
    case 'u': return [{ type: 'underline', children, ...mapped() }]
    case 'sub': return [{ type: 'subscript', children, ...mapped() }]
    case 'sup': return [{ type: 'superscript', children, ...mapped() }]
    default: return undefined
  }
}
