// HTML table reading.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'

import type { Block, Inline, TableCellNode, TableColumnNode, TableNode, TableRowNode } from '../../src/index.ts'

import { asciiLower, attr, attrs, CARRIERS, droppedAttribute, elements, has, report, type HtmlContext } from './html-dom.ts'

import { isBlockElement, treatment } from './html-elements.ts'

import { inlineChildren, reportDroppedBreak } from './html-inline.ts'
import { coalesceWithSources } from './html-inline-whitespace.ts'

import { gridWidth, resolveAlignments } from './html-table-align.ts'

import { extraCellCount, htmlRowspan, htmlSpan } from './html-budget.ts'

import { listTable, wantsListTable } from './html-list-table.ts'

import { cell, coalesce, ImportLimitError, row } from './kit.ts'

import { isKind } from './html-constructs.ts'

import { figureCaption, joinAltLines } from './html-figure.ts'

function tableCell(node: Html.Element, context: HtmlContext, inHead: boolean, rowsLeft: number,
  htmlRowsLeft: number): TableCellNode {
  const budget = context.nodeBudget
  if (budget !== undefined) {
    budget.count += extraCellCount(node, rowsLeft)
    if (budget.count > budget.limit) throw new ImportLimitError('maxNodes', budget.limit)
  }
  const hasBlocks = elements(node).some(child => isBlockElement(child) || treatment(child) === 'div')
  const result: TableCellNode = hasBlocks ? { type: 'table_cell', header: node.tagName === 'th',
    children: context.readers.blockChildren(node, context) } : cell(cellInline(node, context), node.tagName === 'th')
  // C2-M-038, C2-A-091: a cell whose blocks were all dropped keeps one empty cell paragraph.
  if (result.children.length === 0) {
    result.children.push({ type: 'cell_paragraph', children: [] })
    report(context, node, 'import-structure-repaired', 'A table cell whose blocks were all dropped holds an empty paragraph')
  }
  const colspan = htmlSpan(attr(node, 'colspan'), 1_000)
  const rowspan = htmlRowspan(node, context, rowsLeft, htmlRowsLeft)
  if (colspan !== undefined) result.colspan = colspan
  if (rowspan !== undefined) result.rowspan = rowspan
  const declared = cellMarks(node, result, inHead, context)
  const rest = declared?.rest
  const source = rest === undefined ? node : withStyle(node, rest)
  Object.assign(result, attrs(context, source, ['colspan', 'rowspan', 'scope', 'align', 'valign',
    ...(declared !== undefined && rest === undefined ? ['style'] : [])]))
  return result
}

const SCOPES = ['col', 'row', 'colgroup', 'rowgroup'] as const
const VALIGNS = ['top', 'middle', 'bottom', 'baseline'] as const
const ALIGNS = ['left', 'right', 'center'] as const

/** The value of the attribute `name` in lower case when it lies in `set`; one outside it is dropped and reported. */
function cellValue<T extends string>(node: Html.Element, name: string, set: readonly T[], context: HtmlContext): T | undefined {
  const raw = attr(node, name)
  if (raw === undefined) return undefined
  const value = asciiLower(raw)
  if (isKind(set, value)) return value
  report(context, node, 'import-attribute-dropped', `A ${name} value outside its set dropped`)
  return undefined
}

/** C2-M-040: an axis that a declaration gives drops the attribute of that axis, since the declaration wins. */
function cellAxis<T extends string>(node: Html.Element, name: string, set: readonly T[], declared: T | undefined,
  context: HtmlContext): T | undefined {
  if (declared === undefined) return cellValue(node, name, set, context)
  if (has(node, name)) report(context, node, 'import-attribute-dropped', `A ${name} attribute beside a declaration of its axis dropped`)
  return declared
}

/**
 * C2-H-056 to C2-H-058, C2-M-040: the scope, other than the default a render writes on every header cell, and the
 * alignments. Returns what the `style` gave, which then is no authored style beyond its remaining declarations.
 */
function cellMarks(node: Html.Element, result: TableCellNode, inHead: boolean, context: HtmlContext): CellStyle | undefined {
  const scope = cellValue(node, 'scope', SCOPES, context)
  const implied = node.tagName === 'th' && scope === (inHead ? 'col' : 'row')
  if (!implied && scope !== undefined) result.scope = scope
  const style = attr(node, 'style')
  const declared = style === undefined ? undefined : cellStyle(style)
  const align = cellAxis(node, 'align', ALIGNS, declared?.align, context)
  const valign = cellAxis(node, 'valign', VALIGNS, declared?.valign, context)
  if (align !== undefined) result.align = align
  if (valign !== undefined) result.valign = valign
  return declared
}

type CellAlign = typeof ALIGNS[number]
type CellValign = typeof VALIGNS[number]

interface CellStyle {
  align?: CellAlign
  valign?: CellValign
  /** The declarations left once those of a given axis are taken out, joined with `; `. */
  rest?: string
}

/**
 * C2-M-040: a cell `style` read as declarations (C2-M-041). Each axis whose applying declaration holds a value of its
 * set gives the alignment and takes every declaration of its property out; a style that gives no axis is no reading.
 */
function cellStyle(style: string): CellStyle | undefined {
  const all = declarations(style)
  const align = axisValue(all, 'text-align', ALIGNS)
  const valign = axisValue(all, 'vertical-align', VALIGNS)
  if (align === undefined && valign === undefined) return undefined
  const result: CellStyle = {}
  if (align !== undefined) result.align = align
  if (valign !== undefined) result.valign = valign
  const rest = all.filter(item => !(align !== undefined && item.name === 'text-align')
    && !(valign !== undefined && item.name === 'vertical-align')).map(item => item.text).join('; ')
  if (rest !== '') result.rest = rest
  return result
}

function axisValue<T extends string>(all: readonly Declaration[], property: string, set: readonly T[]): T | undefined {
  const applies = applying(all, property)
  if (applies === undefined) return undefined
  const value = asciiLower(applies.value)
  return isKind(set, value) ? value : undefined
}

/** The element with its `style` value replaced, so that the attribute keeps its place among the others. */
function withStyle(node: Html.Element, value: string): Html.Element {
  return { ...node, attrs: node.attrs.map(item => item.name === 'style' ? { ...item, value } : item) }
}

function flattenCellGroup(group: Inline[], pending: Inline[][], hard: boolean): boolean {
  const replaced = replaceCellBreaks(group, hard)
  // C2-M-015: the space a break became joins the text beside it, at every depth of the cell.
  if (replaced) replaceAll(group, coalesceWithSources(group))
  let changed = replaced
  for (const child of group) {
    if (child.type === 'image') changed = joinAltLines(child) || changed
    else if (child.type === 'ruby') for (const pair of child.pairs) pending.push(pair.base, pair.annotation)
    else if ('children' in child && child.type !== 'citation_group') pending.push(child.children)
  }
  return changed
}

/** Copies without spreading: a cell may hold more inlines than a call takes arguments. */
function replaceAll(group: Inline[], joined: Inline[]): void {
  joined.forEach((child, index) => { group[index] = child })
  group.length = joined.length
}

function replaceCellBreaks(group: Inline[], hard: boolean): boolean {
  let replaced = false
  for (let index = 0; index < group.length; index++) {
    const child = group[index]
    if (child?.type !== 'soft_break' && (!hard || child?.type !== 'hard_break')) continue
    group[index] = { type: 'text', value: ' ' }
    replaced = true
  }
  return replaced
}

function cellInline(node: Html.Element, context: HtmlContext): Inline[] {
  const children = inlineChildren(node, context)
  // C2-M-038: a `<br>` at the end of the cell is dropped with the edge of its content (C2-M-019), one at the start here.
  const kept = children.findIndex((child) => child.type !== 'hard_break')
  const dropped = children.splice(0, kept < 0 ? children.length : kept)
  if (flattenCellBreaks(children, false) || dropped.length > 0) {
    report(context, node, 'import-whitespace-normalized', 'HTML table cell line break read as a space')
    for (const br of dropped) reportDroppedBreak(context, br, node)
  }
  return coalesce(children)
}

/** carve#7250: a `<br>` the import leaves no hard break for drops what C2-M-052 would have kept on it. */
export function reportBreakAttributes(context: HtmlContext, node: Html.Element): void {
  for (const item of node.attrs) {
    if (!CARRIERS.has(item.name) && droppedAttribute(item.name, item.value) === undefined) {
      report(context, node, 'import-attribute-dropped', `Attribute ${item.name} of br dropped`)
    }
  }
}

/** A soft break at any depth of a cell, and with `hard` a hard break, reads as a space; returns whether there was one. */
export function flattenCellBreaks(children: Inline[], hard: boolean): boolean {
  const pending: Inline[][] = [children]
  let changed = false
  while (pending.length > 0) {
    const group = pending.pop()
    if (group !== undefined) changed = flattenCellGroup(group, pending, hard) || changed
  }
  return changed
}

function groupRows(node: Html.Element, context: HtmlContext): Html.Element[] {
  if (node.tagName !== 'table') {
    for (const child of elements(node)) {
      if (child.tagName !== 'tr') report(context, child, 'import-structure-repaired', 'Non-row child in table group')
    }
  }
  return elements(node).filter(child => child.nodeName === 'tr')
}

function rows(node: Html.Element, context: HtmlContext, inHead: boolean): TableRowNode[] {
  return rowsOf(groupRows(node, context), context, inHead)
}

function rowsOf(groupRows: Html.Element[], context: HtmlContext, inHead: boolean,
  htmlRowsLeft = groupRows.length): TableRowNode[] {
  const result: TableRowNode[] = groupRows.map((child, index) => {
    for (const entry of elements(child)) {
      if (entry.nodeName !== 'th' && entry.nodeName !== 'td') {
        report(context, entry, 'import-structure-repaired', 'Non-cell child in HTML row')
      }
    }
    return { ...row(elements(child).filter(entry => entry.nodeName === 'th' || entry.nodeName === 'td')
      .map(entry => tableCell(entry, context, inHead, groupRows.length - index, htmlRowsLeft - index))), ...attrs(context, child) }
  })
  clampRowspans(result, groupRows, context)
  return result
}

/** C2-M-037: a row heads the columns when it has cells and each is a `<th>` with no `scope` or with `scope` `col`. */
function headsColumns(tr: Html.Element): boolean {
  const cells = elements(tr).filter(entry => entry.nodeName === 'th' || entry.nodeName === 'td')
  return cells.length > 0 && cells.every(entry => {
    if (entry.nodeName !== 'th') return false
    const scope = attr(entry, 'scope')
    return scope === undefined || asciiLower(scope) === 'col'
  })
}

/** A row whose cells, one at least, are all `<th>`. */
function allHeaderCells(tr: Html.Element): boolean {
  const cells = elements(tr).filter(entry => entry.nodeName === 'th' || entry.nodeName === 'td')
  return cells.length > 0 && cells.every(entry => entry.nodeName === 'th')
}

/**
 * C2-M-037: in a table with no `<thead>`, each `<th>` with no `scope` in the leading all-`<th>` rows of the first body
 * that stay in it takes the `scope` `col` that HTML gives it. `all` are the rows of the body, `lead` of them the head.
 */
function scopeLeadingHeaderRows(all: Html.Element[], lead: number, body: TableRowNode[]): void {
  for (let at = lead; at < all.length && allHeaderCells(all[at] as Html.Element); at++) {
    const cells = elements(all[at] as Html.Element).filter(entry => entry.nodeName === 'th' || entry.nodeName === 'td')
    cells.forEach((entry, index) => {
      const target = body[at - lead]?.children[index]
      if (target !== undefined && attr(entry, 'scope') === undefined) target.scope = 'col'
    })
  }
}

/** C2-A-093, C2-B-174: as in the HTML table model, a row span ends at the last row of its group. */
function clampRowspans(result: TableRowNode[], groupRows: Html.Element[], context: HtmlContext): void {
  result.forEach((tableRow, index) => {
    for (const tableCell of tableRow.children) {
      const room = result.length - index
      if (tableCell.rowspan === undefined || tableCell.rowspan <= room) continue
      const owner = groupRows[index]
      if (owner !== undefined) report(context, owner, 'import-structure-repaired', 'HTML rowspan past the end of its row group clamped')
      if (room > 1) tableCell.rowspan = room
      else delete tableCell.rowspan
    }
  })
}

type TableChildren = Extract<Block, { type: 'table' }>['children']

/**
 * C2-M-037, C2-A-086: the first `<thead>` is the first group and the first `<tfoot>` the last, as HTML displays them;
 * each further one is a body at its place, reported. With no `<thead>`, the leading column-heading rows of the first
 * body are the head, and a body they leave empty is dropped.
 */
function tableGroups(node: Html.Element, context: HtmlContext): TableChildren {
  const groups = elements(node).filter(child => ['thead', 'tbody', 'tfoot'].includes(child.nodeName))
  const head = groups.find(group => group.nodeName === 'thead')
  const foot = groups.find(group => group.nodeName === 'tfoot')
  const bodies = groups.filter(group => group !== head && group !== foot)
  const directRows = groupRows(node, context)
  const firstBody = directRows.length ? node : bodies[0]
  let headRows: TableRowNode[] = []
  const bodyOf = (group: Html.Element): TableRowNode[] => {
    const all = group === node ? directRows : groupRows(group, context)
    if (head !== undefined || group !== firstBody) return rowsOf(all, context, false)
    let lead = 0
    while (lead < all.length && headsColumns(all[lead] as Html.Element)) lead++
    headRows = rowsOf(all.slice(0, lead), context, true, all.length)
    const result = rowsOf(all.slice(lead), context, false)
    scopeLeadingHeaderRows(all, lead, result)
    return result
  }
  const direct = directRows.length ? bodyOf(node) : []
  const children: TableChildren = []
  for (const group of bodies) {
    if (group.nodeName !== 'tbody') report(context, group, 'import-structure-repaired', `A further ${group.nodeName} read as a body`)
    const bodyRows = bodyOf(group)
    const bodyAttrs = attrs(context, group)
    if (bodyRows.length || group !== firstBody || headRows.length === 0) {
      children.push({ type: 'table_body', children: bodyRows, ...bodyAttrs })
    } else if (Object.keys(bodyAttrs).length) {
      report(context, group, 'import-attribute-dropped', 'The attributes of a body its head rows left empty dropped')
    }
  }
  if (direct.length) children.unshift({ type: 'table_body', children: direct })
  if (head !== undefined) children.unshift({ type: 'table_head', children: rows(head, context, true), ...attrs(context, head) })
  else if (headRows.length) children.unshift({ type: 'table_head', children: headRows })
  if (foot !== undefined) children.push({ type: 'table_foot', children: rows(foot, context, false), ...attrs(context, foot) })
  return children
}

/** C2-H-152: the widths of a column group, a percent each. */
function columnWidths(node: Html.Element, context: HtmlContext): (number | undefined)[] {
  const group = elements(node).find(child => child.tagName === 'colgroup')
  return (group === undefined ? [] : elements(group).filter(child => child.tagName === 'col')).map(col => {
    const style = attr(col, 'style')
    const read = style === undefined ? undefined : colStyleWidth(style)
    // C2-M-041: a style that gives no width, holds another declaration or marks its width important is reported.
    if (read !== undefined && (read.width === undefined || read.other || read.important)) {
      report(context, col, 'import-attribute-dropped',
        'A col style that gives no width, holds another declaration or marks its width important dropped')
    }
    return read?.width
  })
}

const ASCII_WHITESPACE = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/gu
/** C2-M-041: `!` and `important` at the end of a value, without ASCII case, ASCII whitespace around the `!`. */
const IMPORTANT = /[\t\n\f\r ]*![\t\n\f\r ]*important$/iu

interface Declaration {
  /** The property name without ASCII whitespace around it, in ASCII lower case. */
  name: string
  /** The value without ASCII whitespace around it and without its important mark. */
  value: string
  important: boolean
  /** The piece as written, without ASCII whitespace around it. */
  text: string
}

/** C2-M-041: a `style` split at each `;` into declarations, an empty piece skipped. */
function declarations(style: string): Declaration[] {
  const result: Declaration[] = []
  for (const piece of style.split(';')) {
    const text = piece.replace(ASCII_WHITESPACE, '')
    if (text === '') continue
    const colon = text.indexOf(':')
    const name = colon < 0 ? '' : asciiLower(text.slice(0, colon).replace(ASCII_WHITESPACE, ''))
    const value = colon < 0 ? '' : text.slice(colon + 1).replace(ASCII_WHITESPACE, '')
    const mark = IMPORTANT.exec(value)
    result.push({ name, value: mark === null ? value : value.slice(0, mark.index), important: mark !== null, text })
  }
  return result
}

/** C2-M-041: the declaration of `property` that applies is the last one marked important, or else the last one. */
function applying(all: readonly Declaration[], property: string): Declaration | undefined {
  let last: Declaration | undefined
  let lastImportant: Declaration | undefined
  for (const item of all) {
    if (item.name !== property) continue
    if (item.important) lastImportant = item
    else last = item
  }
  return lastImportant ?? last
}

/**
 * C2-M-041: the style of a `<col>` read as declarations. The `width` that applies gives a width only where it is
 * `N%`; `other` says whether any other declaration stands beside it, and `important` whether that width is marked
 * important.
 */
function colStyleWidth(style: string): { width: number | undefined, other: boolean, important: boolean } {
  const all = declarations(style)
  const applies = applying(all, 'width')
  return { width: applies === undefined ? undefined : percentWidth(applies.value), other: all.length > 1,
    important: applies?.important === true }
}

/** C2-M-041, C2-B-212: `N%` with N a decimal number above 0 and at most 100, as a fraction. */
function percentWidth(text: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)%$/u.exec(text)
  if (match === null) return undefined
  const value = Number(match[1])
  return value > 0 && value <= 100 ? value / 100 : undefined
}

function tableColumns(children: TableChildren, node: Html.Element, context: HtmlContext): TableColumnNode[] {
  const width = gridWidth(children)
  const widths = columnWidths(node, context)
  return Array.from({ length: width }, (_, index) => {
    const value = widths[index]
    return value === undefined ? { type: 'table_column' as const }
      : { type: 'table_column' as const, width: value }
  })
}

export function table(node: Html.Element, context: HtmlContext): Block {
  const children = tableGroups(node, context)
  const captions = elements(node).filter(child => child.nodeName === 'caption')
  const caption = captions[0]
  // C2-M-041: each caption after the first is dropped with its content.
  for (const extra of captions.slice(1)) report(context, extra, 'import-element-dropped', 'A second caption of a table dropped')
  for (const child of elements(node)) {
    if (!['caption', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup'].includes(child.tagName)) {
      report(context, child, 'import-structure-repaired', `Unsupported table child ${child.tagName}`)
    }
  }
  const captionNode = caption === undefined ? undefined : figureCaption(caption, context)
  const result: TableNode = { type: 'table', children, columns: tableColumns(children, node, context),
    ...(captionNode ? { caption: captionNode } : {}), ...attrs(context, node) }
  if (context.listTable === true && wantsListTable(result)) return listTable(result, node, context)
  resolveAlignments(result)
  return result
}

/** C2-M-036, C2-M-082: a direct div group has no attribute-bearing node in the imported list. */
