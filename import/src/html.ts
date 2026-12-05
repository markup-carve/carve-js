import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import type {
  Attrs, Block, CaptionNode, DocumentNode, FigureGroupNode, ImageNode, Inline, LinkReferenceDefinitionNode, ListItemNode, ListNode,
  TableCellNode, TableColumnNode, TableNode, TableRowNode, Task,
} from '../../src/index.ts'
import { resolveTree } from '../../src/index.ts'
import {
  asciiLower, attr, attrs, CARRIERS, classList, content, directionOf, droppedAttribute, elements, has, hasLanguage,
  ignoredCarrier, isBlank, isCheckbox, isComment, isElement, isRawSpan, readsCarrier, SOURCE_LEVEL,
  isText, oneLine, plain, report, withoutClasses, withoutKeys, type HtmlContext, type MappedAttrs,
} from './html-dom.ts'
import { codeValue, dropElement, isBlockElement, isOrphan, keepsRaw, rawValue, treatment } from './html-elements.ts'
import { TASK_NO_STATE } from '../../src/tree-tables.ts'
import { isTaskMark } from '../../src/ast-nested-types.ts'
import {
  coalesceWithSources, htmlImage, inline, inlineBracketKeys, inlineChildren, normalizeBreaks, reportDroppedBreak, spellReferenceForms,
  trimInlineEdges, dropEdgeBreak, dropRenderBreak, partsAtBreaks, stanzaTail, trimStanzaEnd,
} from './html-inline.ts'
import { collectNotes, hasFootnoteMarker, isFootnoteSection } from './html-notes.ts'
import { applyAdapter, type Adapter } from './html-adapter.ts'
import { abbreviationTemplate, collectTemplates } from './html-template.ts'
import { blockSnippet } from './html-snippets.ts'
import { htmlFragmentParser, parseHtmlDocument } from './html-parser.ts'
import { gridWidth, resolveAlignments } from './html-table-align.ts'
import { listTable, wantsListTable } from './html-list-table.ts'
import { repairNestedGroups } from './html-figure-repair.ts'
import {
  cell, coalesce, complete, documentOf, ensureForeignDepth, imageParagraph, ImportLimitError, isBlockImage, paragraph, row, softText,
  spelledUrl, type ImportResult, type LossSettings,
} from './kit.ts'
import { append } from '../../src/append.ts'
import { derivedTextLimit } from '../../src/derived-text.ts'
import { utf8Length } from '../../src/positions.ts'
import { DEFAULT_LABELS } from '../../src/option-tables.ts'
import { isClaimableName } from '../../src/ast-validate.ts'

function htmlInteger(value: string | undefined): number | undefined {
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

function htmlSpan(value: string | undefined, maximum: number): number | undefined {
  const parsed = htmlInteger(value)
  return parsed !== undefined && parsed > 1 ? Math.min(parsed, maximum) : undefined
}

function extraCellCount(node: Html.Element, rows: number): number {
  const columns = htmlSpan(attr(node, 'colspan'), 1_000) ?? 1
  const down = htmlInteger(attr(node, 'rowspan')) === 0 ? rows : Math.min(htmlSpan(attr(node, 'rowspan'), 65_534) ?? 1, rows)
  return columns * down - 1
}

function queueChildren(node: Html.Element, pending: Html.ChildNode[]): void {
  for (const child of content(node)) pending.push(child)
  if (node.tagName === 'template') {
    for (const child of defaultTreeAdapter.getTemplateContent(node as Html.Template).childNodes) pending.push(child)
  }
}

// The frame of a full document, which a fragment of the same body does not have.
const DOCUMENT_FRAME = new Set(['html', 'head', 'body'])

/**
 * Refuse a caller's parsed-node and depth budgets before reading any table cells. An element of the body's top level
 * stands at depth 1; text and comments are leaves and count toward the nodes only, as in 0.1 (carve-js#5846).
 */
function preflightNodes(root: Html.Document | Html.DocumentFragment, maxNodes?: number, maxDepth?: number): number | undefined {
  if (maxNodes === undefined && maxDepth === undefined) return undefined
  const pending: Html.ChildNode[] = [...root.childNodes]
  const depths: number[] = pending.map(() => 0)
  let count = 0
  while (pending.length > 0) {
    const node = pending.pop()!
    const parent = depths.pop()!
    if (maxNodes !== undefined && ++count > maxNodes) throw new ImportLimitError()
    if (!isElement(node)) continue
    const depth = DOCUMENT_FRAME.has(node.tagName) ? parent : parent + 1
    if (maxDepth !== undefined && depth > maxDepth) throw new ImportLimitError('depth')
    const queued = pending.length
    queueChildren(node, pending)
    for (let at = queued; at < pending.length; at++) depths.push(depth)
  }
  return count
}

function setNodeBudget(context: HtmlContext, parsedNodes: number | undefined, maxNodes: number | undefined): void {
  if (parsedNodes !== undefined && maxNodes !== undefined) context.nodeBudget = { count: parsedNodes, limit: maxNodes }
}

function nodeBudget(settings?: { maxNodes?: number | null }): number | undefined {
  return settings?.maxNodes ?? undefined
}

function depthBudget(settings?: { maxDepth?: number }): number | undefined {
  return settings?.maxDepth
}

function htmlRowspan(node: Html.Element, context: HtmlContext, rowsLeft: number, htmlRowsLeft: number): number | undefined {
  const raw = attr(node, 'rowspan')
  if (htmlInteger(raw) === 0) {
    if (htmlRowsLeft > rowsLeft) {
      report(context, node, 'import-structure-repaired', 'HTML rowspan=0 clamped at the inferred head')
    }
    return rowsLeft > 1 ? rowsLeft : undefined
  }
  return htmlSpan(raw, 65_534)
}

function isPhrasing(node: Html.ChildNode): boolean {
  if (isText(node)) return true
  return isElement(node) && !isBlockElement(node) && !isDisplayImage(node)
}

/** C2-M-065: a comment and a raw element stand among blocks on their own, or inside a run of inline content. */
function isRaw(node: Html.ChildNode): boolean {
  return isComment(node) || (isElement(node) && (treatment(node) === 'raw' || isRawSpan(node)))
}

function isDisplayImage(node: Html.Element): boolean {
  return node.tagName === 'img'
}

function isImage(node: Html.ChildNode): boolean {
  return isElement(node) && isDisplayImage(node)
}

/**
 * Exception C2-M-013: the images of a run of only images, whitespace and comments, or undefined for any other run. An
 * `unwrap` element stands for its children and a `drop` element counts as nothing (C2-M-056), so a `<picture>` is its `<img>`.
 */
function runImages(nodes: Html.ChildNode[]): number | undefined {
  let images = 0
  for (const node of nodes) {
    if (isBlank(node) || isComment(node)) continue
    if (!isElement(node)) return undefined
    if (isDisplayImage(node)) images++
    else if (treatment(node) === 'unwrap') {
      const inner = runImages(content(node))
      if (inner === undefined) return undefined
      images += inner
    } else if (treatment(node) !== 'drop') return undefined
  }
  return images
}

function isImageRun(nodes: Html.ChildNode[]): boolean {
  return (runImages(nodes) ?? 0) > 0
}

/** C2-H-020: a bare image is a block image; C2-H-102: a paragraph of one display formula has the role `math`. */
function runParagraph(children: Inline[]): Block {
  // An inline carrier can disappear under C2-M-050.
  if (isBlockImage(children)) return { type: 'paragraph', role: 'image', children }
  const only = children.length === 1 ? children[0] : undefined
  // C2-B-198: a math block is one display math line, so a formula with a line break stays a plain paragraph.
  if (only?.type === 'math' && only.display && !/[\n\r]/.test(only.value)) return { type: 'paragraph', role: 'math', children }
  return paragraph(children)
}

type DocumentChild = DocumentNode['children'][number]
type Reader<T> = (node: Html.ChildNode, context: HtmlContext) => T[]

/** The blocks of a flow: a run of text and inline elements is one paragraph, as a render writes a bare paragraph (C2-M-012). */
function flow<T extends DocumentChild = Block>(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext,
  reader: Reader<T | Block> = block): (T | Block)[] {
  const result: (T | Block)[] = []
  let run: Html.ChildNode[] = []
  const flush = (): void => {
    const solid = run.filter(node => !isBlank(node))
    // C2-M-013: a run of images, whitespace and comments is one image paragraph per image; C2-M-065: raw nodes alone are blocks.
    if (solid.length > 0 && (solid.every(isRaw) || isImageRun(solid))) {
      for (const node of solid) append(result, reader(node, context))
    } else if (solid.length > 0) {
      const children = trimInlineEdges(normalizeBreaks(coalesceWithSources(run.flatMap(node => inline(node, context))), host, context),
        host, context, run)
      if (children.length > 0) result.push(runParagraph(children))
    }
    run = []
  }
  for (const node of nodes) {
    if (isPhrasing(node) || isImage(node) || isComment(node)) run.push(node)
    else {
      flush()
      append(result, reader(node, context))
    }
  }
  flush()
  return result
}

function blocks(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext): Block[] {
  const result: Block[] = []
  for (const node of flow(nodes, host, context)) result.push(node)
  return result
}

/** The children of the document, and of a section a render opened in it (C2-H-026), where templates stand (C2-H-114). */
function documentChild(node: Html.ChildNode, context: HtmlContext): DocumentChild[] {
  if (!isElement(node)) return block(node, context)
  const template = node.tagName === 'template' ? abbreviationTemplate(node, context) : undefined
  if (template !== undefined) return template
  if (node.tagName === 'section') return section(node, context, documentChild)
  if (['html', 'body'].includes(node.tagName)) {
    wrapperAttributes(node, context)
    return flow(content(node), node, context, documentChild)
  }
  return block(node, context)
}

/** C2-M-004: of `<html>` and `<body>` only `lang` and `dir` reach the document node. */
function wrapperAttributes(node: Html.Element, context: HtmlContext): void {
  for (const entry of node.attrs) {
    if (entry.name !== 'lang' && entry.name !== 'dir' && droppedAttribute(entry.name, entry.value) === undefined) {
      report(context, node, 'import-attribute-dropped', `Attribute ${entry.name} of ${node.tagName} dropped`)
    }
  }
}

function blockChildren(node: Html.Element, context: HtmlContext): Block[] {
  return blocks(content(node), node, context)
}

function block(node: Html.ChildNode, context: HtmlContext): Block[] {
  if (isText(node)) {
    if (isBlank(node)) return []
    return [paragraph(trimInlineEdges(normalizeBreaks(softText(node.value), node, context), node, context))]
  }
  if (isComment(node)) return keepsRaw(node, context) ? [rawBlock(node)] : []
  if (isElement(node)) return blockElement(node, context)
  report(context, node, 'import-element-dropped', 'Doctype dropped')
  return []
}

/** C2-M-065: a raw block value ends with a line feed (C2-A-045). */
function rawBlock(node: Html.ChildNode): Block {
  const value = rawValue(node)
  return { type: 'raw_block', format: 'html', value: value.endsWith('\n') ? value : `${value}\n` }
}

/** C2-M-056, C2-M-058: the treatment of an element among blocks, before the element is read by its row. */
function treatedBlock(node: Html.Element, context: HtmlContext): Block[] | undefined {
  const kind = treatment(node)
  if (kind === 'drop') return node.tagName === 'head' ? head(node, context) : dropElement(node, context)
  if (kind === 'raw' || isRawSpan(node)) return rawElement(node, context)
  if (kind === 'unwrap' || isOrphan(node)) {
    if (node.tagName !== 'html' && node.tagName !== 'body') report(context, node, 'import-element-mapped', `HTML ${node.tagName} unwrapped`)
    return blockChildren(node, context)
  }
  if (kind !== 'div') return undefined
  report(context, node, 'import-element-mapped', `HTML ${node.tagName} read as a div`)
  return [{ type: 'div', children: divChildren(node, context), ...attrs(context, node) }]
}

/** C2-M-059: the first `<summary>` of a `<details>` and the `<legend>` of a `<fieldset>` are its first paragraph. */
function divChildren(node: Html.Element, context: HtmlContext): Block[] {
  const lead = node.tagName === 'details' ? 'summary' : node.tagName === 'fieldset' ? 'legend' : undefined
  const first = lead === undefined ? undefined : elements(node).find(child => child.tagName === lead)
  if (first === undefined) return blockChildren(node, context)
  const rest = content(node).filter(child => child !== first)
  const title = trimInlineEdges(inlineChildren(first, context), first, context)
  return [...(title.length > 0 ? [paragraph(title)] : []), ...blocks(rest, node, context)]
}

/** C2-M-005: the head and everything in it are dropped and reported once; the parser's implied empty head is no fact. */
function head(node: Html.Element, context: HtmlContext): Block[] {
  if (!node.sourceCodeLocation && content(node).length === 0) return []
  return dropElement(node, context)
}

function rawElement(node: Html.Element, context: HtmlContext): Block[] {
  if (has(node, 'data-carve-abbreviations')) {
    ignoredCarrier(context, node, 'data-carve-abbreviations', 'a template is read only at the top level of the flow')
  }
  return keepsRaw(node, context) ? [rawBlock(node)] : []
}

function blockElement(node: Html.Element, context: HtmlContext): Block[] {
  const use = blockSnippet(node, context)
  if (use !== undefined) return use
  const treated = treatedBlock(node, context)
  if (treated !== undefined) return treated
  const simple = simpleBlockElement(node, context) ?? containerElement(node, context)
  if (simple !== undefined) return simple
  switch (node.tagName) {
    case 'ul': case 'ol': case 'menu': return htmlList(node, context)
    case 'pre': return htmlPre(node, context)
    case 'table': return [table(node, context)]
    case 'dl': return definitionList(node, context)
    case 'figure': return [figure(node, context)]
    default: return fallbackBlock(node, context)
  }
}

/** C2-H-047, C2-H-048: the title of the opener on `<pre>`, and its label (C2-H-114). */
function htmlPre(node: Html.Element, context: HtmlContext): Block[] {
  const code = elements(node).find(child => child.nodeName === 'code')
  const classes = code ? classList(code) : []
  const language = classes.find(name => name.startsWith('language-'))?.slice(9)
  if (code && (code.attrs.some(entry => entry.name !== 'class') || classes.some(name => !name.startsWith('language-')))) {
    report(context, code, 'import-attribute-dropped', 'Code element attributes other than language dropped')
  }
  let value = ''
  for (const child of content(node)) {
    const text = codeValue(child, context)
    if (!code || child === code) value += text
  }
  const title = attr(node, 'title')
  const label = codeLabel(node, code, context)
  return [{ type: 'code_block', value: value && !value.endsWith('\n') ? `${value}\n` : value,
    ...(language ? { syntax: language } : {}),
    ...(title !== undefined ? { title: [{ type: 'text' as const, value: oneLine(context, node, 'title', title) }] } : {}),
    ...(label !== undefined ? { groupLabel: label } : {}),
    ...attrs(context, node, title !== undefined ? ['title'] : []) }]
}

/** C2-H-186, C2-B-117: a fence label holds no `]` and no line break, and the `<pre>` holds one `<code>` and nothing else. */
function codeLabel(node: Html.Element, code: Html.Element | undefined, context: HtmlContext): string | undefined {
  const label = attr(node, 'data-carve-label')
  if (label === undefined) return undefined
  const only = code !== undefined && content(node).every(child => child === code)
  if (only && !label.includes(']') && !label.includes('\n') && !label.includes('\r')) return label
  ignoredCarrier(context, node, 'data-carve-label', only ? 'the value is no fence label' : 'the element holds more than its code')
  return undefined
}

function simpleBlockElement(node: Html.Element, context: HtmlContext): Block[] | undefined {
  switch (node.tagName) {
    case 'p': return withContent(paragraphElement(node, context), node, context)
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return withContent(heading(node, Number(node.tagName[1]), context), node, context)
    case 'hr': return [{ type: 'thematic_break', ...attrs(context, node) }]
    case 'blockquote': return [{ type: 'block_quote', children: blockChildren(node, context), ...attrs(context, node) }]
    case 'section': return section(node, context)
    case 'aside': return admonition(node, context) ?? [divElement(node, context)]
    default: return undefined
  }
}

/** C2-M-069: a paragraph, heading or term with no content is dropped; a drop that loses an attribute is reported. */
function withContent<T extends Block | DefinitionEntry>(node: T, element: Html.Element, context: HtmlContext): T[] {
  if (!('children' in node) || node.children.length > 0) return [node]
  if (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined) {
    report(context, element, 'import-structure-repaired', `Empty HTML ${element.tagName} with attributes dropped`)
  }
  return []
}

type DefinitionEntry = Extract<Block, { type: 'definition_list' }>['children'][number]

function paragraphElement(node: Html.Element, context: HtmlContext): Block {
  const children = inlineChildren(node, context)
  return { ...runParagraph(children), ...attrs(context, node, [], true) }
}

/** C2-H-021, C2-A-134: a heading, its true level above six, and whether its id was authored (C2-H-114). */
function heading(node: Html.Element, level: number, context: HtmlContext, id?: HeadingId): Block {
  const own = headingId(node, context)
  const chosen = id ?? own
  const omit = ['id', SOURCE_LEVEL, ...(level > 6 ? ['role', 'aria-level'] : [])]
  const mapped = attrs(context, node, omit, true, true)
  const withId = chosen.authored === undefined ? mapped : { ...mapped, attrs: { ...mapped.attrs, id: chosen.authored } }
  return { type: 'heading', level: sourceLevel(node, level, context), children: inlineChildren(node, context), ...withId }
}

/** C2-H-186, C2-H-208: the level a heading had before `headingShift`, where its carrier gives a valid one. */
function sourceLevel(node: Html.Element, level: number, context: HtmlContext): number {
  const value = attr(node, SOURCE_LEVEL)
  if (value === undefined) return level
  const source = /^[1-9][0-9]*$/u.test(value) ? Number(value) : undefined
  if (source === undefined) ignoredCarrier(context, node, SOURCE_LEVEL, 'the value is no decimal integer of at least 1')
  else if (source >= level) ignoredCarrier(context, node, SOURCE_LEVEL, 'the value is not smaller than the level of the element')
  return source !== undefined && source < level ? source : level
}

interface HeadingId { authored?: string }

function headingId(node: Html.Element, context: HtmlContext): HeadingId {
  const id = attr(node, 'id')
  const explicit = has(node, 'data-carve-explicit-id')
  const generated = has(node, 'data-carve-generated-id')
  if (explicit && generated) {
    ignoredCarrier(context, node, 'data-carve-explicit-id', 'an id is authored or generated, not both')
    return authoredId(node, id, context)
  }
  if ((explicit || generated) && (id === undefined || id === '')) {
    ignoredCarrier(context, node, explicit ? 'data-carve-explicit-id' : 'data-carve-generated-id', 'the element has no id')
    return {}
  }
  if (generated) return {}
  return authoredId(node, id, context)
}

function authoredId(node: Html.Element, id: string | undefined, context: HtmlContext): HeadingId {
  return id === undefined ? {} : { authored: oneLine(context, node, 'id', id) }
}

function headingLevel(node: Html.Element): number | undefined {
  if (/^h[1-6]$/u.test(node.tagName)) return Number(node.tagName[1])
  if (node.tagName !== 'div' || attr(node, 'role') !== 'heading') return undefined
  const level = htmlInteger(attr(node, 'aria-level'))
  return level !== undefined && level > 6 ? level : undefined
}

/** C2-M-027: a render writes no attribute but the id on the section it opens at a heading; C2-M-009 reports other carriers. */
function sectionAttributes(node: Html.Element, context: HtmlContext): void {
  for (const entry of node.attrs) {
    if (CARRIERS.has(entry.name) && !readsCarrier(node, entry.name)) {
      ignoredCarrier(context, node, entry.name, 'a section reads only the id carriers')
      continue
    }
    if (entry.name === 'id' || CARRIERS.has(entry.name) || droppedAttribute(entry.name, entry.value) !== undefined) continue
    report(context, node, 'import-attribute-dropped', `Attribute ${entry.name} of a section dropped`)
  }
}

/** C2-H-026, C2-H-027: a section a render opens at a heading reads back as the heading and the blocks it holds. */
function section<T extends DocumentChild>(node: Html.Element, context: HtmlContext, reader: Reader<T | Block> = block): (T | Block)[] {
  const marked = hasFootnoteMarker(node)
  if (marked && isFootnoteSection(node)) return footnoteSection(node, context)
  const opening = sectionHeading(node)
  if (opening === undefined) {
    for (const name of ['data-carve-explicit-id', 'data-carve-generated-id']) {
      if (has(node, name)) ignoredCarrier(context, node, name, 'the section opens with no heading')
    }
    if (marked) return ordinaryMarkedSection(node, context, reader)
    // C2-M-028: a section that does not open with a heading is a div.
    report(context, node, 'import-element-mapped', 'HTML section without a heading read as a div')
    return [{ type: 'div', children: blockChildren(node, context), ...attrs(context, node) }]
  }
  const { first, level } = opening
  sectionAttributes(node, context)
  const rest = content(node).slice(content(node).indexOf(first) + 1)
  return [heading(first, level, context, sectionId(node, first, context)), ...flow(rest, node, context, reader)]
}

/** The heading a section opens at, so it reads back as the heading and its blocks; undefined when it opens at none. */
function sectionHeading(node: Html.Element): { first: Html.Element, level: number } | undefined {
  const first = elements(node)[0]
  const level = first === undefined ? undefined : headingLevel(first)
  if (first === undefined || level === undefined) return undefined
  return content(node).slice(0, content(node).indexOf(first)).every(isBlank) ? { first, level } : undefined
}

/** A marked section without notes keeps its ordinary attributes when it needs a wrapper. */
function ordinaryMarkedSection<T extends DocumentChild>(
  node: Html.Element, context: HtmlContext, reader: Reader<T | Block>,
): (T | Block)[] {
  const omit = attr(node, 'role') === 'doc-endnotes' ? ['role'] : []
  const mapped = withoutClasses(attrs(context, node, omit), ['footnotes'])
  if (mapped.attrs !== undefined || mapped.lang !== undefined || mapped.dir !== undefined) {
    return [{ type: 'div', children: blockChildren(node, context), ...mapped }]
  }
  return flow(content(node), node, context, reader)
}

/** C2-M-026: the id of the section is the heading's, unless the heading carries an id of its own that differs. */
function sectionId(node: Html.Element, first: Html.Element, context: HtmlContext): HeadingId | undefined {
  const own = attr(first, 'id')
  const outer = attr(node, 'id')
  if (own === undefined || own === '') return headingId(node, context)
  if (outer !== undefined && outer !== own) {
    report(context, node, 'import-attribute-dropped', `Attribute id of a section dropped: its heading carries the id ${own}`)
  }
  return undefined
}

/** C2-H-089: the notes stand at the section; an inline footnote reads back at its reference (C2-H-114). */
function footnoteSection(node: Html.Element, context: HtmlContext): Block[] {
  const ordered = elements(node).find(child => child.tagName === 'ol')
  if (ordered === undefined) return []
  const notes: DocumentNode['children'] = []
  for (const item of elements(ordered).filter(child => child.tagName === 'li')) {
    const id = attr(item, 'id')
    if (!id) { report(context, item, 'import-structure-repaired', 'Footnote has no id'); continue }
    const note = context.notes.get(id)
    if (note?.inline === true) continue
    const key = note?.label ?? footnoteKeyOf(id)
    // C2-M-061: an item whose key would be empty is dropped.
    if (key === '') { report(context, item, 'import-structure-repaired', 'Footnote key is empty'); continue }
    notes.push({ type: 'footnote', key, namespace: 'footnote', children: blockChildren(item, context) })
  }
  append(context.footnotes, notes.filter(note => note.type === 'footnote'))
  const parts = titled(node, context)
  const index = parts.rest.indexOf(ordered)
  const before = parts.rest.slice(0, index)
  // The renderer's rule immediately before the list is structural. Check the original order before discarding
  // pre-list headings, so a break separated from the list by a heading remains ordinary content.
  let separator = before.length - 1
  while (separator >= 0 && isBlank(before[separator]!)) separator--
  const adjacent = before[separator]
  if (adjacent !== undefined && isElement(adjacent) && adjacent.tagName === 'hr' && adjacent.attrs.length === 0) {
    before.splice(separator, 1)
  }
  const visible = before.filter(child => !isElement(child) || headingLevel(child) === undefined)
  return [...flow(visible, node, context), ...notesDirective(node, context, parts),
    ...flow(parts.rest.slice(index + 1), node, context)]
}

/**
 * C2-H-093, C2-H-158: a top-level `::: footnotes` directive places the section and gives it its title and label.
 * A section with either, or with blocks behind it, stood at a directive; its blocks were written before it.
 */
function notesDirective(node: Html.Element, context: HtmlContext, parts: ReturnType<typeof titled>): Block[] {
  const place = placement(node)
  // C2-H-158, C2-M-082: only a top-level directive places the section, so a nested one moves to the end, reported.
  if (place === undefined) {
    report(context, node, 'import-structure-repaired', 'Nested footnote section moved to the end of the document')
    return []
  }
  if (parts.title === undefined && parts.groupLabel === undefined && !place.behind) return []
  return [{ type: 'directive', kind: 'footnotes', children: [], ...(parts.title ? { title: parts.title } : {}),
    ...(parts.groupLabel !== undefined ? { groupLabel: parts.groupLabel } : {}) }]
}

/**
 * Whether blocks stand behind a top-level section, or undefined when it is nested. A section opened at a heading
 * reads back as top-level blocks (C2-H-026), so a footnote section in one is top-level too.
 */
function placement(node: Html.Element): { behind: boolean } | undefined {
  let current: Html.ChildNode = node
  let behind = false
  for (;;) {
    const parent: Html.ParentNode | null = current.parentNode
    if (parent === null) return { behind }
    const siblings = parent.childNodes
    behind ||= siblings.slice(siblings.indexOf(current) + 1).some(child =>
      !isBlank(child) && !(isElement(child) && isFootnoteSection(child)))
    if (parent.nodeName === '#document-fragment' || parent.nodeName === 'body') return { behind }
    if (parent.nodeName !== 'section') return undefined
    const outer = parent as Html.Element
    if (isFootnoteSection(outer) || sectionHeading(outer) === undefined) return undefined
    current = outer
  }
}

function footnoteKeyOf(id: string): string {
  for (const prefix of ['user-content-fn-', 'fn-', 'fn']) if (id.startsWith(prefix)) return id.slice(prefix.length)
  return id
}

export const ADMONITION_KINDS = ['note', 'tip', 'warning', 'danger', 'info', 'success', 'example', 'quote'] as const
const DIRECTIVE_KINDS = ['bibliography', 'footnotes', 'glossary', 'index', 'references', 'toc'] as const

function isKind<T extends string>(kinds: readonly T[], value: string | undefined): value is T {
  return kinds.some(kind => kind === value)
}

/** C2-H-154: `<p class="admonition-title">` and `<p class="div-label">` lead the body of a div or admonition. */
function titled(node: Html.Element, context: HtmlContext): { title?: Inline[], groupLabel?: string, rest: Html.ChildNode[] } {
  const nodes = content(node)
  let index = 0
  const next = (name: string): Html.Element | undefined => {
    while (index < nodes.length && isBlank(nodes[index] ?? nodes[0]!)) index++
    const candidate = nodes[index]
    if (candidate === undefined || !isElement(candidate) || candidate.tagName !== 'p' || attr(candidate, 'class') !== name) return undefined
    index++
    return candidate
  }
  const title = next('admonition-title')
  const label = next('div-label')
  return { ...(title ? { title: inlineChildren(title, context) } : {}),
    ...(label ? { groupLabel: plain(label).replace(/[ \t]*(?:\r\n?|\n)[ \t]*/gu, ' ')
      .replace(/ {2,}/gu, ' ').replace(/^ +| +$/gu, '') } : {}),
    rest: nodes.slice(index) }
}

function admonition(node: Html.Element, context: HtmlContext): Block[] | undefined {
  const classes = classList(node)
  const kind = classes[1]
  if (classes[0] !== 'admonition' || !isKind(ADMONITION_KINDS, kind)) return undefined
  const parts = titled(node, context)
  const label = context.labels[`admonition${kind[0]!.toUpperCase()}${kind.slice(1)}`]
  const omit = [
    ...(parts.title && attr(node, 'aria-labelledby') !== undefined ? ['aria-labelledby'] : []),
    ...(attr(node, 'aria-label') === label ? ['aria-label'] : []),
  ]
  const mapped = withoutKeys(withoutClasses(attrs(context, node), ['admonition', kind]), omit)
  return [{ type: 'admonition', kind, ...(parts.title ? { title: parts.title } : {}),
    ...(parts.groupLabel !== undefined ? { groupLabel: parts.groupLabel } : {}),
    children: flow(parts.rest, node, context), ...mapped }]
}

function containerElement(node: Html.Element, context: HtmlContext): Block[] | undefined {
  if (node.tagName !== 'div') return undefined
  const level = headingLevel(node)
  if (level !== undefined) return [heading(node, level, context)]
  const fault = lineBlockFault(node)
  if (has(node, 'data-carve-line-block') && fault === undefined) return [lineBlock(node, context)]
  if (fault !== undefined && has(node, 'data-carve-line-block')) ignoredCarrier(context, node, 'data-carve-line-block', fault)
  const firstClass = classList(node)[0]
  if (firstClass?.startsWith('ext-') && isClaimableName('leaf', firstClass.slice(4), false) &&
    onlyInlineContent(node)) {
    return [{ type: 'leaf_extension', name: firstClass.slice(4), children: inlineChildren(node, context),
      ...withoutClasses(attrs(context, node), [firstClass]) }]
  }
  if (has(node, 'data-carve-div') && node.attrs.length > 1) {
    ignoredCarrier(context, node, 'data-carve-div', 'the div carries other attributes')
  }
  return [divElement(node, context)]
}

function onlyInlineContent(node: Html.Element): boolean {
  return content(node).every(child => !isElement(child) ||
    (!isBlockElement(child) && treatment(child) !== 'div' && onlyInlineContent(child)))
}

/** C2-H-186: why a `data-carve-line-block` is not read, or undefined when it is. */
function lineBlockFault(node: Html.Element): string | undefined {
  if (has(node, 'data-carve-div')) return 'the element is also a div'
  if (!classList(node).includes('line-block')) return 'the element lacks the class line-block'
  return content(node).every(child => isBlank(child) || (isElement(child) && child.tagName === 'p')) ? undefined
    : 'the element holds more than paragraphs'
}

function divElement(node: Html.Element, context: HtmlContext): Block {
  const parts = titled(node, context)
  const authored = attrs(context, node, [], true)
  const classes = authored.attrs?.classes
  const labelKey = classes?.[0] === 'tabs' ? 'tabsGroup' : classes?.[0] === 'code-group' ? 'codeGroup' : undefined
  const generated = labelKey !== undefined && authored.attrs?.keyValues?.some(([key, value]) =>
    key === 'aria-label' && value === context.labels[labelKey])
  const mapped = generated ? withoutKeys(authored, ['aria-label']) : authored
  const kind = mapped.attrs?.classes?.[0]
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
function lineBlock(node: Html.Element, context: HtmlContext): Block {
  const lines: LineNode[] = []
  context.splitLines = true
  for (const stanza of elements(node).filter(child => child.tagName === 'p')) {
    if (lines.length > 0) lines.push({ type: 'line', children: [] })
    lines.push(...stanzaLines(stanza, context))
  }
  context.splitLines = false
  return { type: 'line_block', children: lines, ...withoutClasses(attrs(context, node), ['line-block']) }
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

/** C2-H-030, C2-H-031, C2-H-037: the marker an ordered list derives its attributes from, and the bullet of `data-marker`. */
function listMarker(node: Html.Element, context: HtmlContext): ListNode['marker'] {
  const carried = attr(node, 'data-marker')
  if (node.tagName !== 'ol') {
    if (carried === undefined || carried === '-' || carried === '*') return { kind: 'bullet', char: carried ?? '-' }
    ignoredCarrier(context, node, 'data-marker', 'the bullet is not a list marker')
    return { kind: 'bullet', char: '-' }
  }
  if (carried !== undefined) ignoredCarrier(context, node, 'data-marker', 'an ordered list has no bullet')
  const type = attr(node, 'type')
  const style = type === 'a' || type === 'A' || type === 'i' || type === 'I' ? type : '1'
  const start = listStart(node, context, style === '1' ? 0 : 1)
  return { kind: 'ordered', style, delimiter: attr(node, 'data-delim') === ')' ? ')' : '.',
    ...(start !== undefined && start !== 1 ? { start } : {}) }
}

// C2-M-031, C2-B-219: a start lies between 0 and 999999999.
const MAX_START = 999_999_999

/**
 * C2-M-031, C2-B-045: the `start` of `<ol>` as an HTML integer; one below `least`, which is 1 on a list of letters
 * or roman numerals, or above the bound is dropped and reported.
 */
function listStart(node: Html.Element, context: HtmlContext, least: number): number | undefined {
  const start = htmlInteger(attr(node, 'start'))
  if (start === undefined || (start >= least && start <= MAX_START)) return start
  report(context, node, 'import-attribute-dropped', `Attribute start of ol dropped: ${start} lies outside ${least} to 999999999`)
  return undefined
}

/** C2-H-034: the attribute-free first `<p>` of an item, after whitespace and the task box, which a tight list leaves bare. */
function firstParagraph(item: Html.Element): Html.Element | undefined {
  for (const entry of content(item)) {
    if (isBlank(entry)) continue
    if (!isElement(entry)) return undefined
    if (entry.tagName === 'p') return entry.attrs.length === 0 ? entry : undefined
    if (entry.tagName !== 'input') return undefined
  }
  return undefined
}

/** C2-H-034: a loose list writes the first paragraph of an item as `<p>`, which a tight list leaves bare. */
function hasLooseItem(node: Html.Element): boolean {
  return elements(node).some(item => item.tagName === 'li' && firstParagraph(item) !== undefined)
}

/**
 * C2-H-018: a `<p>` that a tight list keeps because its bare run would not import as that paragraph: its content is
 * only `<img>` elements, whitespace and comments (C2-M-013), or the next block of the item is a bare `<img>` (C2-M-012).
 */
function isKeptParagraph(item: Html.Element, paragraph: Html.Element): boolean {
  const solid = content(paragraph).filter(entry => !isBlank(entry))
  if (isImageRun(solid)) return true
  const siblings = content(item)
  // A comment is part of a run (C2-M-012), so it does not stand between the paragraph and the image.
  const next = siblings.slice(siblings.indexOf(paragraph) + 1).find(entry => !isBlank(entry) && !isComment(entry))
  return next !== undefined && isImage(next)
}

/** C2-H-186: `data-carve-tight` is ignored where an item writes its first paragraph as an element it does not keep. */
function contradictsTight(node: Html.Element): boolean {
  return elements(node).some(item => {
    if (item.tagName !== 'li') return false
    const paragraph = firstParagraph(item)
    return paragraph !== undefined && !isKeptParagraph(item, paragraph)
  })
}

/**
 * C2-H-186: `data-carve-loose` is ignored where an item holds a run that C2-M-012 reads as a paragraph, other than an
 * image run of C2-M-013, since a loose list writes every paragraph in `<p>`. A task box, also in its label, is no part of
 * the run (C2-M-032).
 */
function hasBareRun(node: Html.Element): boolean {
  return elements(node).some(item => {
    if (item.tagName !== 'li') return false
    let run: Html.ChildNode[] = []
    const paragraph = (): boolean => {
      const solid = run.filter(entry => !isBlank(entry))
      run = []
      return solid.length > 0 && !solid.every(isRaw)
        && !isImageRun(solid)
    }
    const label = labeledBox(item)?.label
    for (const entry of content(item)) {
      if (entry === label || (isElement(entry) && isCheckbox(entry))) continue
      if (isPhrasing(entry) || isImage(entry) || isComment(entry)) run.push(entry)
      else if (paragraph()) return true
    }
    return paragraph()
  })
}

/** C2-H-185, C2-H-186: the spacing an accepted carrier gives, or undefined where neither is accepted. */
function carriedSpacing(node: Html.Element, items: ListItemNode[], context: HtmlContext): 'tight' | 'loose' | undefined {
  const tight = has(node, 'data-carve-tight')
  const loose = has(node, 'data-carve-loose')
  if (tight && loose) {
    ignoredCarrier(context, node, 'data-carve-tight and data-carve-loose', 'the two spacing carriers contradict each other')
    return undefined
  }
  if (tight) {
    if (!contradictsTight(node)) return 'tight'
    ignoredCarrier(context, node, 'data-carve-tight', 'an item writes its first paragraph as an element')
    return undefined
  }
  if (!loose) return undefined
  if (items.length > 1 && !hasBareRun(node)) return 'loose'
  ignoredCarrier(context, node, 'data-carve-loose',
    items.length > 1 ? 'an item holds a bare paragraph run' : 'a list with one item is tight')
  return undefined
}

/**
 * C2-H-138: a spacing carrier says how the list was spaced; without an accepted one the HTML is read as it stands
 * (C2-M-033, C2-H-197). A list with one item is tight (C2-B-062).
 */
function listSpacing(node: Html.Element, items: ListItemNode[], context: HtmlContext): 'tight' | 'loose' {
  const carried = carriedSpacing(node, items, context)
  if (carried !== undefined) return carried
  if (items.length <= 1) return 'tight'
  if (hasLooseItem(node)) return 'loose'
  return items.some(item => item.children.filter(child => child.type !== 'list').length > 1) ? 'loose' : 'tight'
}

/** C2-M-034, C2-M-070: a child of a list that is no item is dropped and reported, and so is a list with no item. */
function htmlList(node: Html.Element, context: HtmlContext): ListNode[] {
  for (const child of content(node)) {
    if (isBlank(child) || isComment(child) || (isElement(child) && child.tagName === 'li')) continue
    report(context, child, 'import-structure-repaired', 'Non-item child of an HTML list dropped')
  }
  const items = elements(node).filter(child => child.nodeName === 'li').map(child => listItem(child, context))
  if (items.length === 0) {
    report(context, node, 'import-structure-repaired', 'HTML list with no item dropped')
    return []
  }
  const tasks = items.some(item => item.task !== undefined)
  const editor = tasks && attr(node, 'data-type') === 'taskList' ? ['data-type'] : []
  const mapped = attrs(context, node, ['start', 'type', 'data-delim', ...editor])
  return [{ type: 'list', children: items, marker: listMarker(node, context), spacing: listSpacing(node, items, context),
    ...(tasks ? withoutClasses(mapped, ['task-list']) : mapped) }]
}

/** C2-M-032: the mark of a task item: a known state attribute, or else the box's `checked`. */
function taskMark(node: Html.Element, checkbox: Html.Element, context: HtmlContext): Task['mark'] {
  const state = attr(node, 'data-task-state')
  if (state !== undefined && isTaskMark(state) && !TASK_NO_STATE.includes(state)) return state
  if (state !== undefined) report(context, node, 'import-attribute-dropped', `Unknown task state ${state} dropped`)
  return attr(checkbox, 'checked') !== undefined || attr(node, 'data-checked') === 'true' ? 'x' : ' '
}

/** The box that an attribute-free `<label>` leading the item holds alone, as Tiptap writes a task item. */
function labeledBox(node: Html.Element): { label: Html.Element, box: Html.Element } | undefined {
  const label = content(node).find(child => !isBlank(child))
  if (label === undefined || !isElement(label) || label.tagName !== 'label' || label.attrs.length > 0) return undefined
  const solid = content(label).filter(child => !isBlank(child) && !isEmptySpan(child))
  const box = solid[0]
  return solid.length === 1 && box !== undefined && isElement(box) && isCheckbox(box) ? { label, box } : undefined
}

function isEmptySpan(node: Html.ChildNode): boolean {
  return isElement(node) && node.tagName === 'span' && node.attrs.length === 0 && content(node).every(isBlank)
}

/** The item's nodes without its box; after a labeled box, an attribute-free `<div>` is the item body. */
function itemNodes(node: Html.Element, checkbox: Html.Element | undefined, label: Html.Element | undefined): Html.ChildNode[] {
  const nodes = content(node).filter(child => child !== checkbox && child !== label)
  if (label === undefined) return nodes
  const at = nodes.findIndex(child => !isBlank(child))
  const body = nodes[at]
  if (body === undefined || !isElement(body) || body.tagName !== 'div' || body.attrs.length > 0) return nodes
  return [...nodes.slice(0, at), ...content(body), ...nodes.slice(at + 1)]
}

/** C2-M-032: the editor markers of a task item: Tiptap's `data-checked` state and `data-type`. */
function taskMarkers(node: Html.Element): string[] {
  const checked = attr(node, 'data-checked')
  return [
    ...(checked === 'true' || checked === 'false' ? ['data-checked'] : []),
    ...(attr(node, 'data-type') === 'taskItem' ? ['data-type'] : []),
  ]
}

/** C2-H-032, C2-H-033: the box of a task item, its state, and the class and style every render gives the item. */
function listItem(node: Html.Element, context: HtmlContext): ListItemNode {
  const labeled = labeledBox(node)
  const direct = elements(node).filter(isCheckbox)
  const [checkbox, ...further] = labeled === undefined ? direct : [labeled.box, ...direct]
  // C2-M-032: each box after the first is dropped, also with rawHtml on.
  for (const box of further) report(context, box, 'import-element-dropped', 'A further checkbox of a task item dropped')
  if (checkbox?.attrs.some(entry => !['type', 'checked', 'disabled', 'aria-label'].includes(entry.name)) === true) {
    report(context, checkbox, 'import-attribute-dropped', 'Checkbox attributes outside task state dropped')
  }
  const nodes = itemNodes(node, checkbox, labeled?.label)
  const lead = nodes[0]
  if (checkbox && lead !== undefined && isText(lead) && lead.value.startsWith(' ')) {
    nodes[0] = { ...lead, value: lead.value.slice(1) }
  }
  const kept = nodes.filter(child => !further.some(box => box === child))
  // C2-M-032, C2-M-053: only a task item reads `data-task-state` into its mark; any other item keeps it as a key.
  const mapped = attrs(context, node, checkbox ? ['data-task-state', ...taskMarkers(node)] : [])
  const own = checkbox ? withoutStyle(withoutClasses(mapped, ['task'])) : mapped
  const task = checkbox ? { task: { mark: taskMark(node, checkbox, context) } } : {}
  return { type: 'list_item', children: bodyBlocks(kept, node, context), ...task, ...own }
}

/** C2-M-116: an item or description left with no block holds the empty line comment of `- %%`. */
function bodyBlocks(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext): Block[] {
  const children = blocks(nodes, host, context)
  if (children.length === 0) children.push({ type: 'comment', form: 'line', value: '' })
  return children
}

function withoutStyle(mapped: MappedAttrs): MappedAttrs {
  const keyValues = mapped.attrs?.keyValues
  if (keyValues === undefined) return mapped
  const style = keyValues.find(([key]) => key === 'style')
  if (style === undefined) return mapped
  const rest = style[1] === 'list-style: none' ? undefined : style[1].startsWith('list-style: none; ') ? style[1].slice(18) : style[1]
  const next = keyValues.flatMap((entry): [string, string][] => entry !== style ? [entry] : rest === undefined ? [] : [['style', rest]])
  return withoutKeys({ ...mapped, attrs: { ...mapped.attrs, keyValues: next } }, [])
}

function figureCaption(node: Html.Element, context: HtmlContext): CaptionNode {
  const children = blockChildren(node, context)
  // A caption line reads its direct paragraph without a block presentation role. A paragraph with its own caption
  // still needs that role to keep the nested caption valid.
  for (const child of children) if (child.type === 'paragraph' && child.caption === undefined) delete child.role
  return { type: 'caption', children, ...attrs(context, node) }
}

/**
 * C2-H-199, C2-H-063, C2-H-064: a figure, a figure group and its panels; a table panel wraps the table bare. A figure
 * that holds one block that can carry a caption is that block, with the caption in its slot and the attributes of
 * the figure (C2-A-082, C2-A-183); any other figure is a figure group of its blocks.
 */
function figure(node: Html.Element, context: HtmlContext, drop: readonly string[] = []): Block {
  const classes = classList(node)
  const group = classes[0] === 'carve-figure-group'
  const caption = elements(node).find(child => child.nodeName === 'figcaption')
  const nodes = content(node).filter(child => child !== caption)
  const children = group ? nodes.flatMap(child => isElement(child) && child.tagName === 'figure' ? [panel(child, context)]
    : block(child, context)) : flow(nodes, node, context)
  const captionPart = caption ? { caption: figureCaption(caption, context) } : {}
  if (group) return figureGroup(context, node, { type: 'figure_group', children, ...captionPart,
    ...withoutClasses(attrs(context, node), ['carve-figure-group']) })
  const own = withoutClasses(attrs(context, node), drop)
  const only = children.length === 1 ? children[0] : undefined
  if (caption !== undefined) joinCaptionedAlt(only, node, context)
  if (only !== undefined && takesCaption(only, caption !== undefined)) {
    const collapsed = { ...only, ...captionPart, ...merged(context, node, own, only) }
    return collapsed.type === 'figure_group' ? figureGroup(context, node, collapsed) : collapsed
  }
  return figureGroup(context, node, { type: 'figure_group', children, ...captionPart, ...own })
}

/** The image of a paragraph that only its wrapped alt text keeps from being a block image (C2-B-197). */
function wrappedImage(block: Block | undefined): ImageNode | undefined {
  if (block?.type !== 'paragraph' || block.children.length !== 1) return undefined
  const only = block.children[0]
  return only?.type === 'image' && only.refForm !== 'shortcut' && only.alt?.includes('\n') === true ? only : undefined
}

/** C2-M-043: only a block image takes a caption, so the alt text of a captioned image stands on one line. */
function joinCaptionedAlt(block: Block | undefined, node: Html.Element, context: HtmlContext): void {
  const image = wrappedImage(block)
  if (image === undefined || block?.type !== 'paragraph') return
  joinAltLines(image)
  block.role = 'image'
  report(context, node, 'import-whitespace-normalized', 'Line break in the alt text of a captioned image read as a space')
}

function joinAltLines(image: ImageNode): boolean {
  if (image.alt?.includes('\n') !== true) return false
  image.alt = image.alt.replaceAll('\n', ' ')
  return true
}

function figureGroup(context: HtmlContext, node: Html.Element, group: FigureGroupNode): FigureGroupNode {
  context.figureGroups ??= new Map()
  context.figureGroups.set(group, node)
  return group
}

/**
 * C2-M-043, C2-H-199: the attributes of a figure and of its block, merged as consecutive attribute blocks are, the
 * figure's first: classes add up, and an id, a key, a `lang` or a `dir` of the block replaces the figure's, which is
 * dropped and reported.
 */
function merged(context: HtmlContext, node: Html.Element, figure: MappedAttrs, block: Block): MappedAttrs {
  const inner: MappedAttrs = {}
  if ('attrs' in block && block.attrs !== undefined) inner.attrs = block.attrs
  if (block.lang !== undefined) inner.lang = block.lang
  if (block.dir !== undefined) inner.dir = block.dir
  if (replacesFigure(figure, inner)) {
    report(context, node, 'import-attribute-dropped', 'A figure attribute that the captioned block replaces dropped')
  }
  const result: MappedAttrs = {}
  const replaced = hasLanguage(inner)
  const outer = replaced ? withoutKeys(figure, ['lang']) : figure
  const attrsOut = mergedAttrs(outer.attrs ?? {}, inner.attrs ?? {})
  if (attrsOut !== undefined) result.attrs = attrsOut
  const lang = replaced ? inner.lang : figure.lang
  const dir = inner.dir ?? figure.dir
  if (lang !== undefined) result.lang = lang
  if (dir !== undefined) result.dir = dir
  return result
}

function replacesFigure(figure: MappedAttrs, inner: MappedAttrs): boolean {
  if (hasLanguage(figure) && hasLanguage(inner)) return true
  if (figure.dir !== undefined && inner.dir !== undefined) return true
  const outer = figure.attrs ?? {}
  const own = inner.attrs ?? {}
  if (outer.id !== undefined && own.id !== undefined) return true
  return (outer.keyValues ?? []).some(([key]) => (own.keyValues ?? []).some(([name]) => name === key))
}

function mergedAttrs(outer: Attrs, own: Attrs): Attrs | undefined {
  const result: Attrs = {}
  const id = own.id ?? outer.id
  if (id !== undefined) result.id = id
  const classes = [...outer.classes ?? [], ...own.classes ?? []]
  if (classes.length > 0) result.classes = classes
  const keys = new Map([...outer.keyValues ?? [], ...own.keyValues ?? []])
  if (keys.size > 0) result.keyValues = [...keys]
  return Object.keys(result).length > 0 ? result : undefined
}

/** C2-M-043, C2-A-082: the blocks with a caption slot, which the figure's caption may fill; a figure group is one. */
function takesCaption(block: Block, captioned: boolean): boolean {
  if (!captioned && wrappedImage(block) !== undefined) return true
  const slot = block.type === 'code_block' || block.type === 'block_quote' || block.type === 'table'
    || block.type === 'figure_group' || (block.type === 'paragraph' && block.role !== undefined)
  return slot && (!captioned || !('caption' in block) || block.caption === undefined)
}

function panel(node: Html.Element, context: HtmlContext): Block {
  const inner = elements(node)
  const only = inner.length === 1 ? inner[0] : undefined
  if (classList(node)[0] === 'carve-figure-panel' && only?.tagName === 'table' && node.attrs.length === 1) return table(only, context)
  return figure(node, context, classList(node)[0] === 'carve-figure-panel' ? ['carve-figure-panel'] : [])
}

function tableCell(node: Html.Element, context: HtmlContext, inHead: boolean, rowsLeft: number,
  htmlRowsLeft: number): TableCellNode {
  const budget = context.nodeBudget
  if (budget !== undefined) {
    budget.count += extraCellCount(node, rowsLeft)
    if (budget.count > budget.limit) throw new ImportLimitError()
  }
  const hasBlocks = elements(node).some(child => isBlockElement(child) || treatment(child) === 'div')
  const result: TableCellNode = hasBlocks ? { type: 'table_cell', header: node.tagName === 'th',
    children: blockChildren(node, context) } : cell(cellInline(node, context), node.tagName === 'th')
  // C2-M-038, C2-A-091: a cell whose blocks were all dropped keeps one empty cell paragraph.
  if (result.children.length === 0) {
    result.children.push({ type: 'cell_paragraph', children: [] })
    report(context, node, 'import-structure-repaired', 'A table cell whose blocks were all dropped holds an empty paragraph')
  }
  const colspan = htmlSpan(attr(node, 'colspan'), 1_000)
  const rowspan = htmlRowspan(node, context, rowsLeft, htmlRowsLeft)
  if (colspan !== undefined) result.colspan = colspan
  if (rowspan !== undefined) result.rowspan = rowspan
  const styled = cellMarks(node, result, inHead, context)
  Object.assign(result, attrs(context, node, ['colspan', 'rowspan', 'scope', 'align', 'valign', ...(styled ? ['style'] : [])]))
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
 * alignments. Returns whether the `style` gave an alignment, which then is no authored style.
 */
function cellMarks(node: Html.Element, result: TableCellNode, inHead: boolean, context: HtmlContext): boolean {
  const scope = cellValue(node, 'scope', SCOPES, context)
  const implied = node.tagName === 'th' && scope === (inHead ? 'col' : 'row')
  if (!implied && scope !== undefined) result.scope = scope
  const declared = cellStyle(attr(node, 'style'))
  const align = cellAxis(node, 'align', ALIGNS, declared?.align, context)
  const valign = cellAxis(node, 'valign', VALIGNS, declared?.valign, context)
  if (align !== undefined) result.align = align
  if (valign !== undefined) result.valign = valign
  return declared !== undefined
}

type CellAlign = typeof ALIGNS[number]
type CellValign = typeof VALIGNS[number]

/** C2-M-040: a `style` exactly as a render writes it (C2-H-057): one declaration of either axis, or both in order. */
function cellStyle(style: string | undefined): { align?: CellAlign, valign?: CellValign } | undefined {
  if (style === undefined) return undefined
  const align = declaration(style, 'text-align: ', ALIGNS)
  if (align !== undefined) return { align }
  const valign = declaration(style, 'vertical-align: ', VALIGNS)
  if (valign !== undefined) return { valign }
  const gap = style.indexOf('; ')
  const first = gap < 0 ? undefined : declaration(style.slice(0, gap + 1), 'text-align: ', ALIGNS)
  const second = gap < 0 ? undefined : declaration(style.slice(gap + 2), 'vertical-align: ', VALIGNS)
  return first !== undefined && second !== undefined ? { align: first, valign: second } : undefined
}

function declaration<T extends string>(text: string, property: string, set: readonly T[]): T | undefined {
  if (!text.startsWith(property) || !text.endsWith(';')) return undefined
  const value = text.slice(property.length, -1)
  return isKind(set, value) ? value : undefined
}

function flattenCellGroup(group: Inline[], pending: Inline[][], dropped: Inline[]): boolean {
  let changed = false
  for (let index = 0; index < group.length; index++) {
    const child = group[index]
    if (child?.type === 'soft_break' || child?.type === 'hard_break') {
      dropped.push(child)
      group[index] = { type: 'text', value: ' ' }
      changed = true
    }
    else if (child?.type === 'image') changed = joinAltLines(child) || changed
    else if (child?.type === 'ruby') for (const pair of child.pairs) pending.push(pair.base, pair.annotation)
    else if (child !== undefined && 'children' in child && child.type !== 'citation_group') pending.push(child.children)
  }
  return changed
}

function cellInline(node: Html.Element, context: HtmlContext): Inline[] {
  const children = inlineChildren(node, context)
  const dropped: Inline[] = []
  if (flattenCellBreaks(children, dropped)) {
    report(context, node, 'import-whitespace-normalized', 'HTML table cell line break read as a space')
    for (const br of dropped) reportDroppedBreak(context, br, node)
  }
  return coalesce(children)
}

/** carve#7250: a `<br>` the import leaves no hard break for drops what C2-M-052 would have kept on it. */
function reportBreakAttributes(context: HtmlContext, node: Html.Element): void {
  for (const item of node.attrs) {
    if (!CARRIERS.has(item.name) && droppedAttribute(item.name, item.value) === undefined) {
      report(context, node, 'import-attribute-dropped', `Attribute ${item.name} of br dropped`)
    }
  }
}

/** A line break at any depth of a cell reads as a space; returns whether there was one. */
export function flattenCellBreaks(children: Inline[], dropped: Inline[] = []): boolean {
  const pending: Inline[][] = [children]
  let changed = false
  while (pending.length > 0) {
    const group = pending.pop()
    if (group !== undefined) changed = flattenCellGroup(group, pending, dropped) || changed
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

/**
 * C2-M-041: the style of a `<col>` read as declarations. The `width` that applies is the last one marked important, or
 * else the last one, and gives a width only where it is `N%`; `other` says whether any other declaration stands beside
 * it, and `important` whether the width that applies is marked important.
 */
function colStyleWidth(style: string): { width: number | undefined, other: boolean, important: boolean } {
  let last: string | undefined
  let lastImportant: string | undefined
  let declarations = 0
  for (const piece of style.split(';')) {
    if (piece.replace(ASCII_WHITESPACE, '') === '') continue
    declarations++
    const colon = piece.indexOf(':')
    if (colon < 0 || piece.slice(0, colon).replace(ASCII_WHITESPACE, '').toLowerCase() !== 'width') continue
    const value = piece.slice(colon + 1).replace(ASCII_WHITESPACE, '')
    const mark = IMPORTANT.exec(value)
    if (mark === null) last = value
    else lastImportant = value.slice(0, mark.index)
  }
  const applies = lastImportant ?? last
  return { width: applies === undefined ? undefined : percentWidth(applies), other: declarations > 1,
    important: lastImportant !== undefined }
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

function table(node: Html.Element, context: HtmlContext): Block {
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
function reportDefinitionGroupAttributes(node: Html.Element, context: HtmlContext): void {
  for (const attribute of node.attrs) {
    if (!CARRIERS.has(attribute.name) && droppedAttribute(attribute.name, attribute.value) === undefined) {
      report(context, node, 'import-attribute-dropped', `Attribute ${attribute.name} of a description list group dropped`)
    }
  }
}

function appendDefinitionGroup(children: DefinitionEntry[], group: Html.Element, context: HtmlContext): void {
  if (group.attrs.length > 0) reportDefinitionGroupAttributes(group, context)
  append(children, definitionEntries(content(group), context, true))
}

function definitionEntries(nodes: Html.ChildNode[], context: HtmlContext, inGroup: boolean): DefinitionEntry[] {
  const children: DefinitionEntry[] = []
  for (const child of nodes) {
    if (isElement(child) && child.nodeName === 'dt') {
      const term: DefinitionEntry = { type: 'definition_term', children: inlineChildren(child, context), ...attrs(context, child) }
      if (term.children.length === 0 && context.commentEmptyTerms === true) term.children.push({ type: 'comment', form: 'line', value: '' })
      children.push(...withContent(term, child, context))
    } else if (isElement(child) && child.nodeName === 'dd') {
      children.push({ type: 'definition_description', children: bodyBlocks(content(child), child, context), ...attrs(context, child) })
    } else if (isElement(child) && child.nodeName === 'div' && !inGroup) {
      // C2-M-036: the HTML Standard allows a div around a group of terms and descriptions.
      appendDefinitionGroup(children, child, context)
    } else if (!isBlank(child) && !isComment(child)) {
      report(context, child, 'import-structure-repaired', 'Non-entry child of a description list dropped')
    }
  }
  return children
}

/** Locate the leading descriptions after the permitted div groups were flattened, for precise repair diagnostics. */
function leadingDescriptions(nodes: Html.ChildNode[], count: number, found: Html.Element[], inGroup = false): void {
  for (const child of nodes) {
    if (found.length === count) return
    if (!isElement(child)) continue
    if (child.nodeName === 'dd') found.push(child)
    else if (child.nodeName === 'div' && !inGroup) leadingDescriptions(content(child), count, found, true)
  }
}

function hasMappedAttrs(node: { attrs?: Attrs, lang?: string, dir?: string }): boolean {
  return node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined
}

function appendOrphan(blocks: Block[], entry: Extract<DefinitionEntry, { type: 'definition_description' }>): void {
  if (!hasMappedAttrs(entry)) {
    append(blocks, entry.children)
    return
  }
  blocks.push({ type: 'div', children: entry.children,
    ...(entry.attrs === undefined ? {} : { attrs: entry.attrs }),
    ...(entry.lang === undefined ? {} : { lang: entry.lang }),
    ...(entry.dir === undefined ? {} : { dir: entry.dir }) })
}

/** An orphan has no native description-list entry; its body precedes the remaining list as sibling blocks. */
function repairLeadingDescriptions(node: Html.Element, children: DefinitionEntry[], context: HtmlContext): Block[] {
  const firstTerm = children.findIndex(entry => entry.type === 'definition_term')
  const count = firstTerm < 0 ? children.length : firstTerm
  const origins: Html.Element[] = []
  leadingDescriptions(content(node), count, origins)
  const blocks: Block[] = []
  for (let index = 0; index < count; index++) {
    const entry = children[index]!
    report(context, origins[index] ?? node, 'import-structure-repaired', 'Leading description without a term unwrapped')
    if (entry.type === 'definition_description') appendOrphan(blocks, entry)
  }
  const mapped = attrs(context, node)
  if (firstTerm >= 0) blocks.push({ type: 'definition_list', children: children.slice(firstTerm) })
  return hasMappedAttrs(mapped) ? [{ type: 'div', children: blocks, ...mapped }] : blocks
}

/** C2-M-036, C2-M-070: a description list with no entry is dropped and reported. */
function definitionList(node: Html.Element, context: HtmlContext): Block[] {
  const children = definitionEntries(content(node), context, false)
  if (children.length === 0) {
    report(context, node, 'import-structure-repaired', 'Description list with no entry dropped')
    return []
  }
  if (children[0]?.type === 'definition_description') return repairLeadingDescriptions(node, children, context)
  return [{ type: 'definition_list', children, ...attrs(context, node) }]
}

function fallbackBlock(node: Html.Element, context: HtmlContext): Block[] {
  if (node.tagName === 'img') {
    const children = htmlImage(node, context)
    if (children.length === 1 && children[0]?.type === 'image') return imageParagraph(children)
    return imageParagraph(trimInlineEdges(normalizeBreaks(coalesceWithSources(children), node, context), node, context))
  }
  const children = trimInlineEdges(inline(node, context), node, context)
  return children.length > 0 ? [paragraph(children)] : []
}

/** The elements that never reach the tree as elements, with their content: their attributes give no entry (C2-M-066). */
function silent(node: Html.Element): boolean {
  const kind = treatment(node)
  return kind === 'drop' || kind === 'raw' || isRawSpan(node) || node.tagName === 'input'
}

/** C2-M-052, C2-M-054: every attribute the tree cannot keep, once; markup inside code and math is dropped unread. */
function auditElement(node: Html.ChildNode, context: HtmlContext): void {
  if (!isElement(node) || silent(node)) return
  for (const attribute of node.attrs) {
    const reason = droppedAttribute(attribute.name, attribute.value)
    if (reason !== undefined) report(context, node, 'import-attribute-dropped', `Attribute ${attribute.name} dropped: ${reason}`)
  }
  if (['math', 'pre', 'code'].includes(node.tagName)) return
  for (const child of content(node)) auditElement(child, context)
}

/** C2-M-002: a document starts, after leading ASCII whitespace and comments, with `<!doctype` or `<html`. */
export function isFullDocument(input: string): boolean {
  let at = 0
  while (at < input.length) {
    const code = input.charCodeAt(at)
    if (code === 32 || code === 9 || code === 10 || code === 12 || code === 13) at++
    else if (input.startsWith('<!--', at)) {
      const end = input.indexOf('-->', at + 4)
      if (end < 0) return false
      at = end + 3
    } else break
  }
  const head = input.slice(at, at + 9).toLowerCase()
  return head === '<!doctype' || head.startsWith('<html')
}

/**
 * C2-M-002: parse5 `parseFragment` with a `body` context, where parse5 defaults to `template`. The children leave the
 * fragment root at once: parse5 splices each one off the front, which is quadratic.
 */
function parseFragment(input: string, sourceLocations = true): Html.DocumentFragment {
  const body = defaultTreeAdapter.createElement('body', html.NS.HTML, [])
  const parser = htmlFragmentParser(body, sourceLocations)
  parser.tokenizer.write(input, true)
  const fragment = defaultTreeAdapter.createDocumentFragment()
  const root = defaultTreeAdapter.getFirstChild(parser.document)
  if (root === null || !('childNodes' in root)) return fragment
  fragment.childNodes = root.childNodes
  root.childNodes = []
  for (const child of fragment.childNodes) child.parentNode = fragment
  return fragment
}

/** What the Markdown and Djot hub adds around the HTML import: carriers set on the parsed HTML, and children restored after it. */
export interface HubHooks {
  prepare?: (nodes: Html.ChildNode[]) => void
  finish?: (children: DocumentNode['children']) => DocumentNode['children']
  markdownEdges?: boolean
  commentEmptyTerms?: boolean
  djotImageAlt?: string | undefined
  /** The reference forms come from the source format, which spells them its own way, not from HTML carriers. */
  sourceForms?: boolean
  /** The text the caller imports, whose length gives the copy budget (C2-M-119). */
  source?: string
}

/** C2-M-119: the budget of the copies made at the line ends of stanzas. */
function copyBudget(hooks: HubHooks, input: string): HtmlContext['copyBudget'] {
  return { left: derivedTextLimit(utf8Length(hooks.source ?? input)), reported: false }
}

export function importHtml(
  input: string, rawHtml = false, hooks: HubHooks = {}, sourceLocations = true, labels: Readonly<Record<string, string>> = {},
  adapter: Adapter = 'generic', settings?: LossSettings & { listTable?: boolean, maxNodes?: number | null, maxDepth?: number },
): ImportResult {
  const full = isFullDocument(input)
  // C2-M-003: U+0000 in text is U+FFFD, where parse5 drops it in body text; the swap keeps every UTF-16 offset.
  const parsed = input.replaceAll('\0', '\ufffd')
  const foreign = full ? parseHtmlDocument(parsed, sourceLocations) : parseFragment(parsed, sourceLocations)
  const maxNodes = nodeBudget(settings)
  // The caller's budgets run first, so a caller limit throws `ImportLimitError` even past the engine depth guard (0.1).
  const parsedNodes = preflightNodes(foreign, maxNodes, depthBudget(settings))
  ensureForeignDepth(foreign, 'html')
  hooks.prepare?.(foreign.childNodes)
  applyAdapter(foreign, adapter)
  const context: HtmlContext = { format: 'html', input, rawHtml, labels: { ...DEFAULT_LABELS, ...labels }, diagnostics: [], deferred: [],
    notes: new Map(), footnotes: [], abbreviations: new Map(), templates: new Map(), definitions: new Map(),
    anchorKeys: new Set(), copyBudget: copyBudget(hooks, input) }
  setNodeBudget(context, parsedNodes, maxNodes)
  if (settings !== undefined) Object.assign(context, { losses: settings, listTable: settings.listTable === true })
  context.markdownEdges = hooks.markdownEdges === true
  context.commentEmptyTerms = hooks.commentEmptyTerms === true
  context.djotImageAlt = hooks.djotImageAlt
  if (!full) fragmentBody(parsed, context)
  collectNotes(foreign.childNodes, context)
  rootLanguage(foreign.childNodes, context)
  for (const child of foreign.childNodes) auditElement(child, context)
  collectTemplates(foreign.childNodes, context)
  const first = foreign.childNodes[0]
  const children = first === undefined ? [] : flow(foreign.childNodes, first, context, documentChild)
  const tail = [...context.footnotes, ...(context.deferred ?? [])]
  const definitions = inlineBracketKeys([children, tail], rebuiltDefinitions(context, children), context)
  const all: DocumentNode['children'] = [...children, ...definitions, ...tail]
  if (context.figureGroups !== undefined) repairNestedGroups(all, context, context.figureGroups)
  spelledForms(all, context, hooks)
  return complete(context, fillEmptyNotes(hooks.finish ? hooks.finish(all) : all))
}

/**
 * C2-M-063: a note left with no block, as one whose only content was its backlink, holds the paragraph of
 * `[^1]: {%%}`. It runs after the hub, whose source formats spell an empty note their own way.
 */
function fillEmptyNotes(children: DocumentNode['children']): DocumentNode['children'] {
  for (const node of children) {
    if (node.type === 'footnote' && node.children.length === 0) {
      node.children.push({ type: 'paragraph', children: [{ type: 'comment', form: 'braced', value: '' }] })
    }
  }
  return children
}

/**
 * C2-H-186: the keys of the definitions the document writes, which the form read-back of a shortcut needs. A heading
 * lookup resolves no shortcut (C2-I-072), so a key whose definition C2-H-198 leaves out does not count.
 */
function spelledForms(all: DocumentNode['children'], context: HtmlContext, hooks: HubHooks): void {
  if (hooks.sourceForms === true) return
  const defined = new Set<string>()
  for (const child of all) if (child.type === 'link_reference_definition') defined.add(child.key)
  spellReferenceForms(all, context, defined)
}

function fragmentBody(input: string, context: HtmlContext): void {
  if (!/<body(?:\s|>)/iu.test(input)) return
  const document = parseHtmlDocument(input, true)
  const html = document.childNodes.find(node => isElement(node) && node.tagName === 'html')
  if (!html || !isElement(html)) return
  const body = elements(html).find(node => node.tagName === 'body')
  if (body?.sourceCodeLocation === undefined) return
  wrapperAttributes(body, context)
  const lang = attr(body, 'lang')
  const dir = directionOf(attr(body, 'dir'))
  if (lang) context.rootLang = lang
  if (dir !== undefined) context.rootDir = dir
}

/** The `href` of the first link of each key in `keys` below `node`, as resolution gave it. */
function resolvedHrefs(node: unknown, keys: Set<string>, found: Map<string, string | undefined>): void {
  if (Array.isArray(node)) {
    for (const item of node) resolvedHrefs(item, keys, found)
    return
  }
  if (typeof node !== 'object' || node === null) return
  const fields = node as Record<string, unknown>
  const key = fields['key']
  if (fields['type'] === 'link' && typeof key === 'string' && keys.has(key) && !found.has(key)) {
    found.set(key, typeof fields['href'] === 'string' ? fields['href'] : undefined)
  }
  for (const value of Object.values(fields)) if (typeof value === 'object') resolvedHrefs(value, keys, found)
}

/**
 * C2-H-198: no definition is rebuilt for a key whose first `<a>` links `#ID` where the heading lookup of the key
 * (C2-I-084) finds the heading with that id in the imported tree; the tree is resolved without those definitions to see.
 */
function rebuiltDefinitions(context: HtmlContext, children: DocumentNode['children']): LinkReferenceDefinitionNode[] {
  const all = [...context.definitions.values()]
  if (context.anchorKeys.size === 0) return all
  const others = all.filter(definition => !context.anchorKeys.has(definition.key))
  const probe = documentOf(context, structuredClone([...children, ...others, ...context.footnotes]))
  const found = new Map<string, string | undefined>()
  resolvedHrefs(resolveTree(probe).document.children, context.anchorKeys, found)
  const kept = all.filter(definition => !context.anchorKeys.has(definition.key) || found.get(definition.key) !== definition.href)
  spellAnchors([children, context.footnotes, context.deferred], kept)
  return kept
}

/** C2-M-050: the `#ID` of a definition that stays is a destination, so it is spelled as one in each of its references. */
function spellAnchors(nodes: unknown, definitions: LinkReferenceDefinitionNode[]): void {
  const spelled = new Map<string, string>()
  for (const definition of definitions) {
    const href = spelledUrl(definition.href)
    if (href !== definition.href) spelled.set(definition.key, href)
    definition.href = href
  }
  if (spelled.size > 0) spellReferences(nodes, spelled)
}

function spellReferences(node: unknown, spelled: ReadonlyMap<string, string>): void {
  if (typeof node !== 'object' || node === null) return
  const fields = node as Record<string, unknown>
  const field = fields['type'] === 'link' ? 'href' : fields['type'] === 'image' ? 'src' : undefined
  const url = field !== undefined && typeof fields['key'] === 'string' ? spelled.get(fields['key']) : undefined
  if (field !== undefined && url !== undefined && fields[field] !== undefined) fields[field] = url
  for (const value of Object.values(fields)) if (typeof value === 'object') spellReferences(value, spelled)
}

function rootLanguage(nodes: Html.ChildNode[], context: HtmlContext): void {
  const html = nodes.find(child => isElement(child) && child.tagName === 'html')
  if (html && isElement(html)) {
    const body = elements(html).find(child => child.tagName === 'body')
    const lang = (body ? attr(body, 'lang') : undefined) ?? attr(html, 'lang')
    const dir = directionOf((body ? attr(body, 'dir') : undefined) ?? attr(html, 'dir'))
    if (lang) context.rootLang = lang
    if (dir !== undefined) context.rootDir = dir
  }
}

