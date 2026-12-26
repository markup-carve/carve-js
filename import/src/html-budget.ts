// HTML numeric attributes and caller input budgets used by the importer.
import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { attr, content, isElement, report, type HtmlContext } from './html-dom.ts'
import { ImportLimitError } from './kit.ts'

export function htmlInteger(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  let index = 0
  while (value[index] === ' ' || value[index] === '\t' || value[index] === '\n' || value[index] === '\r') index++
  const start = index
  if (value[index] === '+' || value[index] === '-') index++
  const digits = index
  while (index < value.length && value.charCodeAt(index) >= 48 && value.charCodeAt(index) <= 57) index++
  if (index === digits) return undefined
  const result = Number(value.slice(start, index))
  return Number.isSafeInteger(result) ? result : undefined
}

export function htmlSpan(value: string | undefined, maximum: number): number | undefined {
  const parsed = htmlInteger(value)
  return parsed !== undefined && parsed > 1 ? Math.min(parsed, maximum) : undefined
}

export function extraCellCount(node: Html.Element, rows: number): number {
  const columns = htmlSpan(attr(node, 'colspan'), 1_000) ?? 1
  const down = htmlInteger(attr(node, 'rowspan')) === 0 ? rows : Math.min(htmlSpan(attr(node, 'rowspan'), 65_534) ?? 1, rows)
  return columns * down - 1
}

function queueChildren(node: Html.Element, pending: Html.ChildNode[]): void {
  for (const child of content(node)) pending.push(child)
  // Only an HTML template has content of its own.
  if (node.tagName === 'template' && node.namespaceURI === html.NS.HTML) {
    for (const child of defaultTreeAdapter.getTemplateContent(node as Html.Template).childNodes) pending.push(child)
  }
}

// The frame of a full document, which a fragment of the same body does not have.
const DOCUMENT_FRAME = new Set(['html', 'head', 'body'])

/**
 * Refuse a caller's parsed-node and depth budgets before reading any table cells. An element of the body's top level
 * stands at depth 1; text and comments are leaves and count toward the nodes only, as in 0.1 (carve-js#5846).
 */
export function preflightNodes(root: Html.Document | Html.DocumentFragment, maxNodes?: number, maxDepth?: number): number | undefined {
  if (maxNodes === undefined && maxDepth === undefined) return undefined
  const pending: Html.ChildNode[] = [...root.childNodes]
  const depths: number[] = pending.map(() => 0)
  let count = 0
  while (pending.length > 0) {
    const node = pending.pop()!
    const parent = depths.pop()!
    if (maxNodes !== undefined && ++count > maxNodes) throw new ImportLimitError('maxNodes', maxNodes)
    if (!isElement(node)) continue
    const depth = DOCUMENT_FRAME.has(node.tagName) ? parent : parent + 1
    if (maxDepth !== undefined && depth > maxDepth) throw new ImportLimitError('maxDepth', maxDepth)
    const queued = pending.length
    queueChildren(node, pending)
    for (let at = queued; at < pending.length; at++) depths.push(depth)
  }
  return count
}

export function setNodeBudget(context: HtmlContext, parsedNodes: number | undefined, maxNodes: number | undefined): void {
  if (parsedNodes !== undefined && maxNodes !== undefined) context.nodeBudget = { count: parsedNodes, limit: maxNodes }
}

export function nodeBudget(settings?: { maxNodes?: number | null }): number | undefined {
  return settings?.maxNodes ?? undefined
}

export function depthBudget(settings?: { maxDepth?: number | null }): number | undefined {
  return settings?.maxDepth ?? undefined
}

export function htmlRowspan(node: Html.Element, context: HtmlContext, rowsLeft: number, htmlRowsLeft: number): number | undefined {
  const raw = attr(node, 'rowspan')
  if (htmlInteger(raw) === 0) {
    if (htmlRowsLeft > rowsLeft) {
      report(context, node, 'import-structure-repaired', 'HTML rowspan=0 clamped at the inferred head')
    }
    return rowsLeft > 1 ? rowsLeft : undefined
  }
  return htmlSpan(raw, 65_534)
}
