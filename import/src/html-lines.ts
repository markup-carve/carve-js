// HTML div and line-block reading.
import { DIRECTIVE_KINDS, isKind, titled } from './html-constructs.ts'
import { type DefaultTreeAdapterTypes as Html } from 'parse5'

import type { Block, Inline } from '../../src/index.ts'

import {
  attrs, classList, content, elements, has, isBlank, isElement, isText, withoutClasses, withoutKeys, type HtmlContext
} from './html-dom.ts'

import {
  coalesceWithSources, inline, normalizeBreaks, reportDroppedBreak, dropEdgeBreak, dropRenderBreak, partsAtBreaks,
  stanzaTail, trimStanzaEnd
} from './html-inline.ts'

import { reportBreakAttributes } from './html-table.ts'


import { append } from '../../src/append.ts'

export function lineBlockFault(node: Html.Element): string | undefined {
  if (has(node, 'data-carve-div')) return 'the element is also a div'
  if (!classList(node).includes('line-block')) return 'the element lacks the class line-block'
  return content(node).every(child => isBlank(child) || (isElement(child) && child.tagName === 'p')) ? undefined
    : 'the element holds more than paragraphs'
}

type FlowReader = (nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext) => Block[]

export function divElement(node: Html.Element, context: HtmlContext, flow: FlowReader): Block {
  const parts = titled(node, context)
  const authored = attrs(context, node, [], node.tagName === 'div')
  const classes = classList(node)
  const labelKey = classes?.[0] === 'tabs' ? 'tabsGroup' : classes?.[0] === 'code-group' ? 'codeGroup' : undefined
  const generated = labelKey !== undefined && authored.attrs?.keyValues?.some(([key, value]) =>
    key === 'aria-label' && value === context.labels[labelKey])
  const mapped = generated ? withoutKeys(authored, ['aria-label']) : authored
  const kind = classes[0]
  const head = { ...(parts.title ? { title: parts.title } : {}),
    ...(parts.groupLabel !== undefined ? { groupLabel: parts.groupLabel } : {}) }
  // C2-H-157: a directive that places nothing is a div with its kind as the first class.
  if (isKind(DIRECTIVE_KINDS, kind)) {
    return { type: 'directive', kind, ...head, children: flow(parts.rest, node, context), ...withoutClasses(mapped, [kind]) }
  }
  return { type: 'div', ...head, children: flow(parts.rest, node, context), ...mapped }
}

// carve#6777: C2-H-043 writes the whole run of spaces and tabs, so a U+00A0 run beside a space or tab was authored.
const NBSP_RUN = /(?<![ \t\u00a0])\u00a0{2,}(?![ \t\u00a0])/g

/** C2-H-043: one paragraph per stanza, a line per `<br>`, and the no-break spaces of whitespace runs as spaces. */
export function lineBlock(node: Html.Element, context: HtmlContext): Block {
  const lines: LineNode[] = []
  context.splitLines = true
  for (const stanza of elements(node).filter(child => child.tagName === 'p')) {
    if (lines.length > 0) lines.push({ type: 'line', children: [] })
    lines.push(...stanzaLines(stanza, context))
  }
  context.splitLines = false
  return { type: 'line_block', children: lines, ...withoutClasses(attrs(context, node, [], true), ['line-block']) }
}

type LineNode = Extract<Block, { type: 'line_block' }>['children'][number]

function stanzaLines(stanza: Html.Element, context: HtmlContext): LineNode[] {
  const lines: LineNode[] = []
  const nodes = content(stanza)
  let last = nodes.length - 1
  while (last >= 0 && !isLineBreak(nodes[last]!)) last--
  let current: Html.ChildNode[] = []
  let rest: StanzaRest | undefined
  for (const [index, child] of nodes.entries()) {
    if (!isLineBreak(child)) { current.push(child); continue }
    const parts = lineInline(readNodes(current, context), stanza, context, lines.length === 0 ? 'stanza' : 'break', 'break')
    current = []
    if (index === last) rest = stanzaRest(nodes.slice(index + 1), context)
    endAtBreak(parts.at(-1)!, child, rest?.empty === true, context)
    lines.push(...asLines(parts))
    if (rest !== undefined) break
  }
  if (rest !== undefined) append(context.diagnostics, rest.reports)
  if (rest?.empty === true) return lines
  const children = rest?.children ?? readNodes(current, context)
  return [...lines, ...asLines(lineInline(children, stanza, context, lines.length === 0 ? 'stanza' : 'break', 'stanza'))]
}

function isLineBreak(node: Html.ChildNode): node is Html.Element { return isElement(node) && node.tagName === 'br' }

function readNodes(nodes: Html.ChildNode[], context: HtmlContext): Inline[] {
  return nodes.flatMap(node => inline(node, context))
}

/** The import of what follows a stanza's last `<br>`, with its reports, which come after those of the `<br>`. */
interface StanzaRest { children: Inline[], empty: boolean, reports: HtmlContext['diagnostics'] }

function stanzaRest(nodes: Html.ChildNode[], context: HtmlContext): StanzaRest {
  const mark = context.diagnostics.length
  const children: Inline[] = []
  let empty = true
  for (const node of nodes) {
    const part = inline(node, context)
    empty &&= part.length === 0 || (isText(node) && /^[ \t\r\n]*$/.test(node.value))
    append(children, part)
  }
  return { children, empty, reports: context.diagnostics.splice(mark) }
}

/** carve#6785, carve#7412: a `<br>` followed only by what imports to nothing is the hard break of the stanza's last line. */
function endAtBreak(line: Inline[], br: Html.Element, last: boolean, context: HtmlContext): void {
  // carve#6786, C2-H-195 row 17: keep the break where the line cannot be written without it.
  if (last || needsBreak(line)) line.push({ type: 'hard_break', ...attrs(context, br) })
  else reportBreakAttributes(context, br)
}

function asLines(parts: Inline[][]): LineNode[] {
  return parts.map((children): LineNode => ({ type: 'line', children }))
}

function needsBreak(children: Inline[]): boolean {
  const end = children.at(-1)
  return end === undefined || (end.type === 'text' && /[ \t]$/.test(end.value))
}

type Edge = 'stanza' | 'break'

/**
 * The lines of the content between two edges of a stanza. A line feed is read by C2-M-015 and C2-M-017 first: at the
 * stanza's edges it is C2-M-018, after a `<br>` it is the layout of a render, and inside the content it ends a line,
 * as the canonical source spells it (CC-2797, carve#7411).
 */
function lineInline(read: Inline[], host: Html.Element, context: HtmlContext, before: Edge, after: Edge): Inline[][] {
  const children = coalesceWithSources(read)
  if (before === 'break') dropRenderBreak(children, host, context)
  // C2-M-017: a line feed directly before a `<br>` is removed with the break, in the same report.
  if (after === 'break') children.push({ type: 'hard_break' })
  const content = normalizeBreaks(children, host, context)
  if (after === 'break') content.pop()
  if (before === 'stanza') dropEdgeBreak(content, false, host, context)
  if (after === 'stanza') dropEdgeBreak(content, true, host, context)
  // Counted after the line endings, which own the spaces around them (carve#7423).
  const tail = after === 'stanza' ? stanzaTail(content) : 0
  const parts = partsAtBreaks(content)
  // carve#6785: a `<br>` at the end of an inline element that ends the stanza is the hard break of the last line.
  const atEnd = after === 'stanza' && content.at(-1)?.type === 'hard_break'
  if (atEnd) parts.pop()
  const lines = parts.map(({ children: part, end }, index) => {
    leadingSpaces(part)
    const line = restoreRuns(coalesceWithSources(part))
    if (end !== undefined) endLine(line, end, atEnd && index === parts.length - 1, host, context)
    return line
  })
  const last = lines.length - 1
  if (tail !== 0) lines[last] = trimStanzaEnd(lines[last]!, tail, host.childNodes.at(-1) ?? host, context)
  return lines
}

/** carve#7424, C2-H-195 row 17: a line that ends in spaces keeps the break of its line feed or `<br>`, and so does an empty one. */
function endLine(line: Inline[], end: Inline, last: boolean, host: Html.Element, context: HtmlContext): void {
  if (end.type === 'hard_break') {
    if (last || needsBreak(line)) line.push(end)
    else reportDroppedBreak(context, end, host)
  } else if (line.length > 0 && needsBreak(line)) line.push({ type: 'hard_break' })
}

/** C2-M-111: the no-break spaces that lead a line read as spaces. */
function leadingSpaces(children: Inline[]): void {
  let spaces = ''
  while (children[0]?.type === 'non_breaking_space') { children.shift(); spaces += ' ' }
  const lead = children[0]
  if (lead?.type === 'text' && lead.value.startsWith('\u00a0')) {
    let count = 0
    while (lead.value[count] === '\u00a0') count++
    const next = lead.value[count]
    if (next !== ' ' && next !== '\t') {
      spaces += ' '.repeat(count)
      lead.value = lead.value.slice(count)
    }
  }
  if (spaces !== '') {
    if (lead?.type === 'text') lead.value = spaces + lead.value
    else children.unshift({ type: 'text', value: spaces })
  }
}

/** C2-H-043: a run of two or more no-break spaces inside a line is what a run of two or more columns writes. */
function restoreRuns(children: Inline[]): Inline[] {
  for (const child of children) {
    if (child.type === 'text') child.value = child.value.replace(NBSP_RUN, run => ' '.repeat(run.length))
    // An image's text sits in `alt` and an inline footnote's in the note, outside the line.
    else if (child.type !== 'image' && child.type !== 'inline_footnote' && 'children' in child) restoreRuns(child.children as Inline[])
  }
  return children
}
