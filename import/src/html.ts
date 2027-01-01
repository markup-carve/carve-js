import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'

import type { Block, DocumentNode, Inline, LinkReferenceDefinitionNode } from '../../src/index.ts'

import { resolveTree } from '../../src/index.ts'

import {
  attr, attrs, CARRIERS, classList, content, directionOf, droppedAttribute, elements, has, ignoredCarrier, isBlank,
  isComment, isElement, isRawSpan, readsCarrier, SOURCE_LEVEL, isText, oneLine, report, withoutClasses, withoutKeys,
  type HtmlContext
} from './html-dom.ts'

import { codeValue, dropElement, isBlockElement, isOrphan, keepsRaw, rawValue, treatment } from './html-elements.ts'

import {
  coalesceWithSources, htmlImage, inline, inlineBracketKeys, inlineChildren, normalizeBreaks, spellReferenceForms,
  trimInlineEdges
} from './html-inline.ts'

import { collectNotes, hasFootnoteMarker, isFootnoteSection } from './html-notes.ts'
import { restoreUnheld } from './html-reference-attrs.ts'

import { applyAdapter, type Adapter } from './html-adapter.ts'
import type { AlignmentClasses } from './html-alignment-classes.ts'

import { collectTemplates } from './html-template.ts'

import { blockSnippet } from './html-snippets.ts'

import { htmlFragmentParser, parseHtmlDocument } from './html-parser.ts'

import { depthBudget, nodeBudget, preflightNodes, setNodeBudget } from './html-budget.ts'

import { hintListTables } from './html-list-table-hint.ts'
import { htmlList } from './html-list.ts'
import { isImage, isImageRun, isPhrasing, isRaw } from './html-shared.ts'

import { headingLevel, sectionHeading } from './html-sections.ts'
import { table } from './html-table.ts'

import { figure } from './html-figure.ts'
import { divElement, lineBlock, lineBlockFault } from './html-lines.ts'
import { ADMONITION_KINDS, isKind, titled, titleNodes } from './html-constructs.ts'
import { definitionList } from './html-definitions.ts'

export { flattenCellBreaks } from './html-table.ts'
export { ADMONITION_KINDS } from './html-constructs.ts'
import { repairNestedGroups } from './html-figure-repair.ts'

import {
  complete, documentOf, ensureForeignDepth, imageParagraph, isBlockImage, paragraph, softText, spelledUrl,
  type ImportResult, type LossSettings
} from './kit.ts'

import { append } from '../../src/append.ts'

import { derivedTextLimit } from '../../src/derived-text.ts'

import { utf8Length } from '../../src/positions.ts'

import { DEFAULT_LABELS } from '../../src/option-tables.ts'

import { isClaimableName } from '../../src/ast-validate.ts'
import { MAX_TREE_DEPTH } from '../../src/ast-validate-schema.ts'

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
export function flow<T extends DocumentChild = Block>(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext,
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
    const template = node.nodeName === 'template' && isElement(node) && context.templates.get(node)?.length
    if (!template && (isPhrasing(node) || isImage(node) || isComment(node))) run.push(node)
    else {
      flush()
      append(result, reader(node, context))
    }
  }
  flush()
  return result
}

export function blocks(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext): Block[] {
  const result: Block[] = []
  for (const node of flow(nodes, host, context)) result.push(node)
  return result
}

/** The children of the document, and of a section a render opened in it (C2-H-026), where templates stand (C2-H-114). */
function documentChild(node: Html.ChildNode, context: HtmlContext): DocumentChild[] {
  if (!isElement(node)) return block(node, context)
  const template = node.tagName === 'template' ? context.templates.get(node) : undefined
  if (template !== undefined && (template.length > 0 || !has(node, 'data-carve-frontmatter'))) return template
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

export function blockChildren(node: Html.Element, context: HtmlContext): Block[] {
  return blocks(content(node), node, context)
}

export function block(node: Html.ChildNode, context: HtmlContext): Block[] {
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
  if (kind === 'raw') return rawElement(node, context)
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
  if (has(node, 'data-carve-abbreviations') && !context.templates.has(node)) {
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
    case 'ul': case 'ol': case 'menu': return htmlList(node, context, bodyBlocks)
    case 'pre': return htmlPre(node, context)
    case 'table': return [table(node, context)]
    case 'dl': return definitionList(node, context, { bodyBlocks, withContent })
    case 'figure': return [figure(node, context)]
    default: return fallbackBlock(node, context)
  }
}

/** C2-M-030: the language of a `<pre>`, the first one that a `<code>` of it names. Any other attribute of a `<code>` is reported. */
function codeLanguage(codes: readonly Html.Element[], context: HtmlContext): string | undefined {
  const isLanguage = (name: string): boolean => name.startsWith('language-')
  const classes = codes.map(classList)
  const language = classes.flat().find(isLanguage)
  for (const [at, code] of codes.entries()) {
    if (code.attrs.every(entry => entry.name === 'class') && classes[at]!.every(name => name === language)) continue
    report(context, code, 'import-attribute-dropped', 'Code element attributes other than language dropped')
  }
  return language?.slice(9)
}

/**
 * C2-M-030: the text of a `<pre>`, or of its `<code>` children with the whitespace between them. Its other text is
 * dropped, with one report where it is not whitespace alone.
 */
function preValue(node: Html.Element, codes: ReadonlySet<Html.ChildNode>, context: HtmlContext): string {
  let value = ''
  let between = ''
  let left = codes.size
  let isTextLost = false
  for (const child of content(node)) {
    const text = codeValue(child, context, '\n')
    if (codes.size === 0) value += text
    else if (codes.has(child)) {
      value += left === codes.size ? text : between + text
      between = ''
      left--
    } else {
      const blank = text.replace(/[^ \t\n\f\r]+/gu, '')
      isTextLost ||= blank !== text
      between += blank
    }
  }
  if (isTextLost) report(context, node, 'import-structure-repaired', 'Text beside the code element of a pre dropped')
  return value
}

/** C2-H-047, C2-H-048: the title of the opener on `<pre>`, and its label (C2-H-114). */
function htmlPre(node: Html.Element, context: HtmlContext): Block[] {
  const codes = elements(node).filter(child => child.nodeName === 'code')
  const language = codeLanguage(codes, context)
  const value = preValue(node, new Set(codes), context)
  const title = attr(node, 'title')
  const label = codeLabel(node, codes[0], context)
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
    case 'aside': return admonition(node, context) ?? [divElement(node, context, flow)]
    default: return undefined
  }
}

/**
 * C2-M-069: a paragraph, heading or term with no content is dropped; a drop that loses an attribute is reported. So is
 * a heading of Djot, Markdown or GFM (carve#8879): its author wrote a heading, where empty HTML tags carry nothing.
 */
export function withContent<T extends Block | DefinitionEntry>(node: T, element: Html.Element, context: HtmlContext): T[] {
  if (!('children' in node) || node.children.length > 0) return [node]
  if (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined) {
    report(context, element, 'import-structure-repaired', `Empty HTML ${element.tagName} with attributes dropped`)
  } else if (node.type === 'heading' && context.throughHub === true) {
    report(context, element, 'import-structure-repaired', 'Empty heading dropped')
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
  const { visible, behind } = besideNotes(ordered, parts.rest)
  return [...flow(visible, node, context), ...notesDirective(node, context, parts), ...flow(behind, node, context)]
}

/** The nodes of a footnote section that are written at its place: those before its list and those behind it. */
function besideNotes(ordered: Html.Element, rest: Html.ChildNode[]): { visible: Html.ChildNode[], behind: Html.ChildNode[] } {
  const index = rest.indexOf(ordered)
  const before = rest.slice(0, index)
  // The renderer's rule immediately before the list is structural. Check the original order before discarding
  // pre-list headings, so a break separated from the list by a heading remains ordinary content.
  let separator = before.length - 1
  while (separator >= 0 && isBlank(before[separator]!)) separator--
  const adjacent = before[separator]
  if (adjacent !== undefined && isElement(adjacent) && adjacent.tagName === 'hr' && adjacent.attrs.length === 0) {
    before.splice(separator, 1)
  }
  return { visible: before.filter(child => !isElement(child) || headingLevel(child) === undefined), behind: rest.slice(index + 1) }
}

/** Whether `node` gives a block at its place. A footnote section gives one for its title, its label and what stands beside its notes. */
function givesBlock(node: Html.ChildNode): boolean {
  if (isBlank(node)) return false
  if (!isElement(node) || !isFootnoteSection(node)) return true
  const ordered = elements(node).find(child => child.tagName === 'ol')
  const { title, label, rest } = titleNodes(node)
  if (ordered === undefined) return true
  const { visible, behind } = besideNotes(ordered, rest)
  return title !== undefined || label !== undefined || [...visible, ...behind].some(child => !isBlank(child))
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
    behind ||= siblings.slice(siblings.indexOf(current) + 1).some(givesBlock)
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
      ...withoutClasses(attrs(context, node, [], true), [firstClass]) }]
  }
  if (has(node, 'data-carve-div') && node.attrs.length > 1) {
    ignoredCarrier(context, node, 'data-carve-div', 'the div carries other attributes')
  }
  return [divElement(node, context, flow)]
}

function onlyInlineContent(node: Html.Element): boolean {
  return content(node).every(child => !isElement(child) ||
    (!isBlockElement(child) && treatment(child) !== 'div' && onlyInlineContent(child)))
}

/** C2-H-186: why a `data-carve-line-block` is not read, or undefined when it is. */
/** C2-H-030, C2-H-031, C2-H-037: the marker an ordered list derives its attributes from, and the bullet of `data-marker`. */
/** C2-M-116: an item or description left with no block holds the empty line comment of `- %%`. */
export function bodyBlocks(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext): Block[] {
  const children = blocks(nodes, host, context)
  if (children.length === 0) children.push({ type: 'comment', form: 'line', value: '' })
  return children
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

/** Where the parse stops: `html` and `body` do not count for a caller's `maxDepth`, which is checked before the engine limit. */
const PARSE_DEPTH = MAX_TREE_DEPTH + 2

/**
 * C2-M-002: parse5 `parseFragment` with a `body` context, where parse5 defaults to `template`. The children leave the
 * fragment root at once: parse5 splices each one off the front, which is quadratic.
 */
function parseFragment(input: string, sourceLocations = true): Html.DocumentFragment {
  const body = defaultTreeAdapter.createElement('body', html.NS.HTML, [])
  const parser = htmlFragmentParser(body, sourceLocations, PARSE_DEPTH)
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
  throughHub?: boolean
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

interface HtmlSettings extends LossSettings {
  listTable?: boolean
  maxNodes?: number | null
  maxDepth?: number | null
  alignmentClasses?: AlignmentClasses
}

function htmlContext(input: string, rawHtml: boolean, hooks: HubHooks, labels: Readonly<Record<string, string>>,
  settings: HtmlSettings | undefined): HtmlContext {
  const context: HtmlContext = { format: 'html', input, rawHtml,
    labels: { ...DEFAULT_LABELS, ...labels }, diagnostics: [], deferred: [],
    readers: { block, blockChildren, flow, inline, table },
    notes: new Map(), footnotes: [], abbreviations: new Map(), templates: new Map(), definitions: new Map(),
    anchorKeys: new Set(), copyBudget: copyBudget(hooks, input) }
  if (settings !== undefined) Object.assign(context, { losses: settings, listTable: settings.listTable === true,
    alignmentClasses: settings.alignmentClasses })
  context.markdownEdges = hooks.markdownEdges === true
  context.throughHub = hooks.throughHub === true
  context.djotImageAlt = hooks.djotImageAlt
  return context
}

function readFlow(roots: Html.Document | Html.DocumentFragment, context: HtmlContext): DocumentChild[] {
  collectTemplates(roots.childNodes, context, node => sectionHeading(node) !== undefined)
  const first = roots.childNodes[0]
  return first === undefined ? [] : flow(roots.childNodes, first, context, documentChild)
}

/** The elements whose snippet carrier an import of `roots` accepts. */
function acceptedCarriers(roots: Html.Document | Html.DocumentFragment, context: HtmlContext): ReadonlySet<Html.Element> {
  const accepted = new Set<Html.Element>()
  context.acceptedCarriers = accepted
  collectNotes(roots.childNodes, context)
  readFlow(roots, context)
  return accepted
}

export function importHtml(
  input: string, rawHtml = false, hooks: HubHooks = {}, sourceLocations = true, labels: Readonly<Record<string, string>> = {},
  adapter: Adapter = 'generic', settings?: HtmlSettings,
): ImportResult {
  const full = isFullDocument(input)
  // C2-M-003: U+0000 in text is U+FFFD, where parse5 drops it in body text; the swap keeps every UTF-16 offset.
  const parsed = input.replaceAll('\0', '\ufffd')
  const foreign = full ? parseHtmlDocument(parsed, sourceLocations, PARSE_DEPTH) : parseFragment(parsed, sourceLocations)
  const maxNodes = nodeBudget(settings)
  // The caller's budgets run first, so a caller limit that the parsed part exceeds throws `ImportLimitError` even past
  // the engine depth guard (0.1).
  const parsedNodes = preflightNodes(foreign, maxNodes, depthBudget(settings))
  ensureForeignDepth(foreign, 'html')
  hooks.prepare?.(foreign.childNodes)
  const newContext = (): HtmlContext => htmlContext(input, rawHtml, hooks, labels, settings)
  // The trial import has no node budget: its tree holds elements that the page pass takes out of the real one.
  applyAdapter(foreign, adapter, rawHtml, roots => acceptedCarriers(roots, newContext()))
  const context = newContext()
  setNodeBudget(context, parsedNodes, maxNodes)
  if (!full) fragmentBody(parsed, context)
  collectNotes(foreign.childNodes, context)
  rootLanguage(foreign.childNodes, context)
  for (const child of foreign.childNodes) auditElement(child, context)
  const children = readFlow(foreign, context)
  const tail = [...context.footnotes, ...(context.deferred ?? [])]
  const definitions = keptDefinitions(context, children, tail)
  const all: DocumentNode['children'] = [...children, ...definitions, ...tail]
  spelledForms(all, context, hooks)
  if (context.figureGroups !== undefined) repairNestedGroups(all, context, context.figureGroups)
  const result = complete(context, fillEmptyNotes(hooks.finish ? hooks.finish(all) : all))
  // Only a direct HTML import has settings, and only it reads `listTable`.
  if (settings !== undefined && settings.listTable !== true) result.diagnostics = hintListTables(result.tree, result.diagnostics)
  return result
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
/** C2-H-191, C2-H-198, C2-H-185: the definitions that stay; the carrier attributes of one that goes stay on its references. */
function keptDefinitions(context: HtmlContext, children: DocumentNode['children'], tail: DocumentNode['children']):
  LinkReferenceDefinitionNode[] {
  const definitions = inlineBracketKeys([children, tail], rebuiltDefinitions(context, children), context)
  if (context.definitionAttrs !== undefined) restoreUnheld([children, tail], new Set(definitions.map(({ key }) => key)))
  return definitions
}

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

