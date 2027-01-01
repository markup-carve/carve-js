// The parse5 reading shared by the HTML import modules, and the import state of one document.
import { defaultTreeAdapter, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { impliedClose } from './html-parser.ts'
import type {
  AbbreviationDefNode, Attrs, Block, FigureGroupNode, FootnoteNode, Inline, LinkReferenceDefinitionNode,
} from '../../src/index.ts'
import {
  attrsOf, classNames, finding, isKey, VALUE_REPORTS, type Context, type HtmlImportCode, type ImportDiagnostic,
} from './kit.ts'
import type { TemplateBlock } from './html-template.ts'
import type { DefinitionAttrs } from './html-reference-attrs.ts'
import { mappedAlignment, type AlignmentClasses } from './html-alignment-classes.ts'

/** C2-H-115: the reserved names that a render with `roundtrip` writes; `data-carve-src` is reserved and never written. */
export const CARRIERS: ReadonlySet<string> = new Set([
  'data-marker', 'data-carve-explicit-id', 'data-carve-generated-id', 'data-carve-ref', 'data-carve-ref-collapsed',
  'data-carve-ref-shortcut', 'data-carve-ref-attrs', 'data-carve-autolink', 'data-carve-footnote-label', 'data-carve-inline-footnote',
  'data-carve-raw', 'data-carve-abbreviations', 'data-carve-frontmatter', 'data-carve-label', 'data-carve-tight', 'data-carve-xref',
  'data-carve-caption-number', 'data-carve-div', 'data-carve-line-block', 'data-carve-src', 'data-carve-source-level',
  'data-carve-snippet', 'data-carve-snippet-mark', 'data-carve-snippet-scope', 'data-carve-snippets', 'data-carve-loose',
])

/** C2-H-186: the level of a heading before `headingShift` (C2-H-208); only a heading reads it. */
export const SOURCE_LEVEL = 'data-carve-source-level'

/** C2-H-186: the element classes named by the carrier table's Read on column. */
const CARRIER_READ_ON: Readonly<Record<string, readonly string[]>> = {
  'data-marker': ['ul', 'ol'],
  'data-carve-explicit-id': ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'section'],
  'data-carve-generated-id': ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'section'],
  'data-carve-ref': ['a', 'img'],
  'data-carve-ref-collapsed': ['a', 'img'],
  'data-carve-ref-shortcut': ['a', 'img'],
  'data-carve-ref-attrs': ['a', 'img'],
  'data-carve-autolink': ['a'],
  // Only a footnote reference and a note of the footnote section read these, and their readers omit them here.
  'data-carve-footnote-label': [],
  'data-carve-inline-footnote': [],
  'data-carve-snippet-mark': [],
  'data-carve-raw': ['span'],
  'data-carve-abbreviations': ['template'],
  'data-carve-frontmatter': ['template'],
  'data-carve-label': ['pre'],
  'data-carve-tight': ['ul', 'ol'],
  'data-carve-loose': ['ul', 'ol'],
  'data-carve-xref': ['a'],
  'data-carve-caption-number': ['span'],
  'data-carve-div': ['div'],
  'data-carve-line-block': ['div'],
  'data-carve-source-level': ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div'],
  'data-carve-snippets': ['template'],
}

/** C2-H-186: carriers that any element may hold; their readers decide where they stand. */
const READ_ANYWHERE: ReadonlySet<string> = new Set(['data-carve-snippet', 'data-carve-snippet-scope'])

export function readsCarrier(node: Html.Element, name: string, heading = false): boolean {
  if (node.tagName === 'div' && (name === SOURCE_LEVEL || name === 'data-carve-explicit-id' || name === 'data-carve-generated-id')) {
    return heading
  }
  return name === 'data-carve-src' || READ_ANYWHERE.has(name) || (CARRIER_READ_ON[name]?.includes(node.tagName) ?? false)
}

/** A note of the footnote section, by the id of its item (C2-H-089). */
export interface NoteEntry { item: Html.Element, label?: string, inline: boolean }

export interface HtmlContext extends Context {
  /** Entry reader operations supplied by the importer, below the individual element readers. */
  readers: {
    inline(node: Html.ChildNode, context: HtmlContext): Inline[]
    block(node: Html.ChildNode, context: HtmlContext): Block[]
    blockChildren(node: Html.Element, context: HtmlContext): Block[]
    flow(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext): Block[]
    table(node: Html.Element, context: HtmlContext): Block
  }
  labels: Readonly<Record<string, string>>
  alignmentClasses?: AlignmentClasses
  notes: Map<string, NoteEntry>
  /** The absolute URL that the `<base>` of the document names, without its fragment. */
  baseUrl?: string
  /** The footnotes the references named, in the order of the section. */
  footnotes: FootnoteNode[]
  /** C2-H-114: the abbreviation definitions read from templates, by key. */
  abbreviations: Map<string, AbbreviationDefNode>
  /** C2-H-114: a definition for each reference key, from the destination and title of its first resolved reference. */
  definitions: Map<string, LinkReferenceDefinitionNode>
  /** C2-H-198: the keys whose first element is an `<a>` with an `href` of the form `#ID`. */
  anchorKeys: Set<string>
  /** C2-H-225: the definition attributes each key's first reference named, or null where it named none. */
  definitionAttrs?: Map<string, DefinitionAttrs | null>
  /** Whether a collapsed or shortcut form carrier was read, so the form read-back has work (C2-H-186). */
  referenceForms?: boolean
  /** The templates that stand where a render writes them, and the blocks each holds. */
  templates: Map<Html.Element, TemplateBlock[]>
  /** C2-H-217: the ordinals of the accepted snippet carriers. */
  snippetOrdinals?: Set<string>
  /** The elements whose snippet carrier was accepted: set only on the context of the page pass's trial import. */
  acceptedCarriers?: Set<Html.Element> | undefined
  /** Parsed HTML nodes plus table slots charged when the table reader builds cells. */
  nodeBudget?: { count: number, limit: number }
  /** C2-M-112: a table with a cell of blocks becomes a list table. */
  listTable?: boolean
  /** Elements known to give no inline, which the reader skips: set only on the scratch context of the C2-M-113 range walk. */
  dropped?: WeakSet<Html.Element>
  /** Markdown and GFM through the hub: a block's edges keep U+000C. */
  markdownEdges?: boolean
  /**
   * Djot, Markdown and GFM through the hub: an empty term keeps an empty line comment, as an empty item does (C2-A-186),
   * and a dropped empty heading is reported.
   */
  throughHub?: boolean
  /** The Djot hub carries an authored image `alt` separately from the image label. */
  djotImageAlt?: string | undefined
  /** A stanza of a line block is read: a line end inside an inline element splits the element (carve#7425). */
  splitLines?: boolean
  /** C2-M-119: what the copies of split elements may still cost. */
  copyBudget: { left: number, reported: boolean }
  /** C2-M-118: each figure group the reader made, with its `<figure>`, for the nested-group repair. */
  figureGroups?: Map<FigureGroupNode, Html.Element>
}

export function attr(node: Html.Element, name: string): string | undefined {
  return node.attrs.find(item => item.name === name)?.value
}

/** C2-M-032: an `<input>` whose type is the keyword `checkbox`, compared without ASCII case as HTML compares it. */
export function isCheckbox(node: Html.Element): boolean {
  return node.tagName === 'input' && asciiLower(attr(node, 'type') ?? '') === 'checkbox'
}

export function has(node: Html.Element, name: string): boolean {
  return node.attrs.some(item => item.name === name)
}

export function isElement(node: Html.ChildNode): node is Html.Element { return defaultTreeAdapter.isElementNode(node) }
export function isText(node: Html.ChildNode): node is Html.TextNode { return defaultTreeAdapter.isTextNode(node) }
export function isComment(node: Html.ChildNode): node is Html.CommentNode { return defaultTreeAdapter.isCommentNode(node) }
export function content(node: Html.Element): Html.ChildNode[] { return node.childNodes }
export function elements(node: Html.Element): Html.Element[] { return content(node).filter(isElement) }

export function isBlank(node: Html.ChildNode): boolean {
  if (!isText(node)) return false
  for (let index = 0; index < node.value.length; index++) {
    const code = node.value.charCodeAt(index)
    if (code !== 32 && code !== 9 && code !== 10 && code !== 12 && code !== 13) return false
  }
  return true
}

export function plain(node: Html.ChildNode): string {
  if (isText(node)) return node.value
  if (!isElement(node)) return ''
  return content(node).map(plain).join('')
}

function located(node: Html.ChildNode): Html.ChildNode | undefined {
  if (node.sourceCodeLocation) return node
  let parent = node.parentNode
  while (parent !== null && defaultTreeAdapter.isElementNode(parent)) {
    if (parent.sourceCodeLocation) return parent
    parent = parent.parentNode
  }
  return undefined
}

function firstSourceStart(node: Html.ChildNode): number | undefined {
  let start = node.sourceCodeLocation?.startOffset
  if (isElement(node)) {
    for (const child of content(node)) {
      const childStart = firstSourceStart(child)
      if (childStart !== undefined) start = Math.min(start ?? childStart, childStart)
    }
  }
  return start
}

function nextSourceStart(node: Html.ChildNode, after: number): number | undefined {
  const start = node.sourceCodeLocation?.startOffset
  if (start !== undefined && start >= after) return start
  if (!isElement(node)) return undefined
  let next: number | undefined
  for (const child of content(node)) {
    const candidate = nextSourceStart(child, after)
    if (candidate !== undefined) next = Math.min(next ?? candidate, candidate)
  }
  return next
}

function lastSourceEnd(node: Html.ChildNode): number | undefined {
  let end = node.sourceCodeLocation?.endOffset
  if (isElement(node)) {
    for (const child of content(node)) {
      const childEnd = lastSourceEnd(child)
      if (childEnd !== undefined) end = Math.max(end ?? childEnd, childEnd)
    }
  }
  return end
}

function nextSiblingStart(parent: Html.Element, current: Html.ChildNode, start: number): number | undefined {
  const siblings = content(parent)
  let next: number | undefined
  for (let index = siblings.indexOf(current) + 1; index < siblings.length; index++) {
    const sibling = siblings[index]
    if (sibling === undefined) continue
    const candidate = nextSourceStart(sibling, start)
    if (candidate !== undefined) next = Math.min(next ?? candidate, candidate)
  }
  return next
}

/** The next source token after an inserted element closes it, unless its parent closes first. */
function impliedEnd(node: Html.ChildNode, start: number, inputLength?: number): number | undefined {
  let current = node
  let parent = current.parentNode
  let end = isElement(node) ? impliedClose.get(node) ?? inputLength : inputLength
  while (parent !== null && defaultTreeAdapter.isElementNode(parent)) {
    const next = nextSiblingStart(parent, current, start)
    if (next !== undefined) end = Math.min(end ?? next, next)
    const source = parent.sourceCodeLocation
    if (source) {
      const close = source.endTag?.startOffset ?? source.endOffset
      if (close >= start) end = Math.min(end ?? close, close)
    }
    current = parent
    parent = parent.parentNode
  }
  const contentEnd = lastSourceEnd(node)
  return contentEnd === undefined ? end : Math.max(end ?? contentEnd, contentEnd)
}

/** C2-M-081: an inserted element starts where the token that caused it starts. */
function location(node: Html.ChildNode, inputLength?: number): [number | undefined, number | undefined] {
  if (isElement(node) && !node.sourceCodeLocation) {
    const start = firstSourceStart(node)
    if (start !== undefined) return [start, impliedEnd(node, start, inputLength)]
  }
  const found = located(node)?.sourceCodeLocation
  return [found?.startOffset, found?.endOffset]
}

export function at(node: Html.ChildNode): [number | undefined, number | undefined] { return location(node) }

/** C2-M-081: the lower-case tag name, or `#comment`, `#text` or `#doctype`. */
export function foreignType(node: Html.ChildNode): string {
  if (isElement(node)) return node.tagName.toLowerCase()
  if (isText(node)) return '#text'
  return isComment(node) ? '#comment' : '#doctype'
}

/** A parsed element keeps one source range across its diagnostics. */
const RANGES = new WeakMap<ImportDiagnostic[], WeakMap<Html.ChildNode, [number | undefined, number | undefined]>>()

export function report(context: Context, node: Html.ChildNode, code: HtmlImportCode, message: string): ImportDiagnostic {
  const cache = RANGES.get(context.diagnostics) ?? new WeakMap<Html.ChildNode, [number | undefined, number | undefined]>()
  RANGES.set(context.diagnostics, cache)
  const range = cache.get(node) ?? location(node, context.input.length)
  cache.set(node, range)
  const [start, end] = range
  return finding(context, code, foreignType(node), message, start, end)
}

/** The values each list of reports names, since an element can be read twice and a scratch reading reports elsewhere. */
const JOINED = new WeakMap<ImportDiagnostic[], WeakMap<Html.Element, Set<string>>>()

/** C2-M-052: an attribute block and a link tail stand on one line, so each line break in a value is read as a space. */
export function oneLine(context: Context, node: Html.Element, name: string, value: string): string {
  if (!/[\n\r]/u.test(value)) return value
  const elements = JOINED.get(context.diagnostics) ?? new WeakMap<Html.Element, Set<string>>()
  JOINED.set(context.diagnostics, elements)
  const names = elements.get(node) ?? new Set<string>()
  elements.set(node, names)
  if (!names.has(name)) {
    VALUE_REPORTS.add(report(context, node, 'import-whitespace-normalized', `Line break in the attribute ${name} read as a space`))
  }
  names.add(name)
  return value.replace(/\r\n?|\n/gu, ' ')
}

/** C2-H-114: a carrier the HTML around it contradicts, or one with a malformed value, is not read (C2-M-009). */
export function ignoredCarrier(context: Context, node: Html.Element, name: string, reason: string): void {
  report(context, node, 'import-carrier-ignored', `Carrier ${name} ignored: ${reason}`)
}

export function classList(node: Html.Element): string[] {
  return classNames(attr(node, 'class') ?? '')
}

/** ASCII letters in lower case, other characters as they are: HTML compares these values without ASCII case. */
export function asciiLower(value: string): string {
  return value.replace(/[A-Z]/gu, letter => letter.toLowerCase())
}

/** C2-M-052 row `dir`: `ltr`, `rtl` or `auto` in any ASCII letter case, kept in lower case. */
export function directionOf(value: string | undefined): 'ltr' | 'rtl' | 'auto' | undefined {
  const dir = value === undefined ? undefined : asciiLower(value)
  return dir === 'ltr' || dir === 'rtl' || dir === 'auto' ? dir : undefined
}

export interface MappedAttrs { attrs?: Attrs, lang?: string, dir?: 'ltr' | 'rtl' | 'auto' }

const ALIGN_VALUES = ['left', 'right', 'center']

/** C2-M-075: the value of `text-align: VALUE;` as C2-H-015 reads it, trimmed and folded, or undefined. */
function alignStyle(style: string | undefined): string | undefined {
  if (style === undefined || !style.startsWith('text-align: ') || !style.endsWith(';')) return undefined
  const value = asciiLower(style.slice('text-align: '.length, -1).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ''))
  return ALIGN_VALUES.includes(value) ? value : undefined
}


/** C2-M-052, C2-M-054: the attributes dropped wherever they stand, and why; undefined for one the tree can keep. */
export function droppedAttribute(name: string, value: string): string | undefined {
  if (name.startsWith('on')) return 'an event handler'
  if (name === 'srcdoc' || name === 'formaction') return 'a dropped attribute'
  if (name === 'dir') return directionOf(value) === undefined ? 'an invalid direction' : undefined
  return isKey(name) || CARRIERS.has(name) ? undefined : 'a name that is no key'
}

/** C2-I-030: the values `{:tag}` spells. Any other `lang` is an ordinary key (C2-M-052). */
function isLanguageTag(value: string): boolean {
  return /^(?:[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)?$/.test(value)
}

/** Whether `mapped` carries a `lang`, as the field or as a key. */
export function hasLanguage(mapped: MappedAttrs): boolean {
  return mapped.lang !== undefined || mapped.attrs?.keyValues?.some(([key]) => key === 'lang') === true
}

function isAuthored(item: { name: string, value: string }, omit: readonly string[]): boolean {
  if (omit.includes(item.name) || item.name === 'dir') return false
  if (item.name === 'lang') return !isLanguageTag(item.value)
  return !CARRIERS.has(item.name) && droppedAttribute(item.name, item.value) === undefined
}

/**
 * The authored attributes of `node`: without `omit`, the reserved names (C2-H-186) and the names C2-M-052 drops, which
 * the audit of the document reports. With `alignStyle`, an exact alignment declaration is the key `align`, and an
 * `align` attribute beside it is dropped and reported, since the declaration wins in a browser (C2-M-075).
 */
function reportUnreadCarrier(
  context: HtmlContext, node: Html.Element, name: string, heading: boolean, omit: readonly string[],
): void {
  if (!CARRIERS.has(name) || omit.includes(name) || readsCarrier(node, name, heading)) return
  ignoredCarrier(context, node, name, name === SOURCE_LEVEL ? 'the element is no heading' : 'the element does not read this carrier')
}

function authoredEntry(
  context: HtmlContext, node: Html.Element, item: { name: string, value: string }, omit: readonly string[],
  styled: boolean, alignStyled: boolean,
): [string, string] | undefined {
  if (node.tagName === 'img' && item.name === context.djotImageAlt) return ['alt', item.value]
  if (!isAuthored(item, omit)) return undefined
  if (styled && item.name === 'align') {
    report(context, node, 'import-attribute-dropped', 'An align attribute beside a text-align declaration dropped')
    return undefined
  }
  const align = item.name === 'style' && alignStyled ? alignStyle(item.value) : undefined
  if (align !== undefined) return ['align', align]
  return [item.name, item.name === 'class' ? item.value : oneLine(context, node, item.name, item.value)]
}

export function attrs(
  context: HtmlContext, node: Html.Element, omit: readonly string[] = [], alignStyled = false, heading = false,
): MappedAttrs {
  const styled = alignStyled && alignStyle(attr(node, 'style')) !== undefined
  const mappedClass = alignStyled && context.alignmentClasses !== undefined &&
    (node.tagName === 'p' || node.tagName === 'div' || /^h[1-6]$/.test(node.tagName))
    ? mappedAlignment(attr(node, 'style'), attr(node, 'align'), context.alignmentClasses) : undefined
  const entries = authoredEntries(context, node, omit, styled, alignStyled, heading, mappedClass)
  const result: MappedAttrs = languageOf(node)
  const mapped = attrsOf(entries)
  if (mappedClass !== undefined) {
    result.attrs = { ...mapped, classes: [...(mapped?.classes ?? []), mappedClass.className] }
    return result
  }
  if (mapped) result.attrs = mapped
  return result
}

function authoredEntries(
  context: HtmlContext, node: Html.Element, omit: readonly string[], styled: boolean,
  alignStyled: boolean, heading: boolean, mappedClass: ReturnType<typeof mappedAlignment>,
): [string, string][] {
  const entries: [string, string][] = []
  if (mappedClass === undefined) {
    for (const item of node.attrs) {
      reportUnreadCarrier(context, node, item.name, heading, omit)
      const entry = authoredEntry(context, node, item, omit, styled, alignStyled)
      if (entry !== undefined) entries.push(entry)
    }
    return entries
  }
  for (const item of node.attrs) {
    reportUnreadCarrier(context, node, item.name, heading, omit)
    const entry = mappedEntry(context, node, item, omit, styled, alignStyled, mappedClass)
    if (entry !== undefined) entries.push(entry)
  }
  return entries
}

function mappedEntry(
  context: HtmlContext, node: Html.Element, item: { name: string, value: string }, omit: readonly string[],
  styled: boolean, alignStyled: boolean, mappedClass: NonNullable<ReturnType<typeof mappedAlignment>>,
): [string, string] | undefined {
  if (item.name === 'align') {
    if (mappedClass.fromStyle) {
      report(context, node, 'import-attribute-dropped', 'An align attribute beside a text-align declaration dropped')
    }
    return undefined
  }
  if (mappedClass.fromStyle && item.name === 'style') {
    return mappedClass.restStyle === '' ? undefined : ['style', oneLine(context, node, 'style', mappedClass.restStyle ?? '')]
  }
  return authoredEntry(context, node, item, omit, styled, alignStyled)
}

function languageOf(node: Html.Element): MappedAttrs {
  const result: MappedAttrs = {}
  let hasDirection = false
  for (const item of node.attrs) {
    if (item.name === 'lang' && result.lang === undefined && isLanguageTag(item.value)) result.lang = item.value
    if (item.name === 'dir' && !hasDirection) {
      const dir = directionOf(item.value)
      if (dir !== undefined) result.dir = dir
      hasDirection = true
    }
  }
  return result
}

/** The attributes of `mapped` with the classes `drop` removed, as the renderer adds them to every element of a kind. */
export function withoutClasses(mapped: MappedAttrs, drop: readonly string[]): MappedAttrs {
  const classes = mapped.attrs?.classes?.filter(name => !drop.includes(name))
  if (mapped.attrs === undefined || classes === undefined) return mapped
  const next: Attrs = { ...mapped.attrs }
  if (classes.length > 0) next.classes = classes
  else delete next.classes
  const result: MappedAttrs = { ...mapped }
  if (Object.keys(next).length > 0) result.attrs = next
  else delete result.attrs
  return result
}

/** The attributes of `mapped` without the keys `drop`, which the renderer derives from the node. */
export function withoutKeys(mapped: MappedAttrs, drop: readonly string[]): MappedAttrs {
  const keyValues = mapped.attrs?.keyValues?.filter(([key]) => !drop.includes(key))
  if (mapped.attrs === undefined || keyValues === undefined) return mapped
  const next: Attrs = { ...mapped.attrs }
  if (keyValues.length > 0) next.keyValues = keyValues
  else delete next.keyValues
  const result: MappedAttrs = { ...mapped }
  if (Object.keys(next).length > 0) result.attrs = next
  else delete result.attrs
  return result
}

/** Renames the keys `names` maps, in place; a key whose new name is already present keeps its name. */
export function renamedKeys(mapped: MappedAttrs, names: Readonly<Record<string, string>>): MappedAttrs {
  const keyValues = mapped.attrs?.keyValues
  if (keyValues === undefined || !keyValues.some(([key]) => Object.hasOwn(names, key))) return mapped
  const present = new Set(keyValues.map(([key]) => key))
  const renamed = keyValues.map(([key, value]): [string, string] => {
    const target = Object.hasOwn(names, key) ? names[key]! : undefined
    return target !== undefined && !present.has(target) ? [target, value] : [key, value]
  })
  return { ...mapped, attrs: { ...mapped.attrs, keyValues: renamed } }
}

export type BlockReader = (node: Html.ChildNode, context: HtmlContext) => Block[]

function isFormatChar(code: number, first: boolean): boolean {
  const letter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
  return first ? letter : letter || (code >= 48 && code <= 57) || code === 45 || code === 95
}

/** C2-B-225: an ASCII letter, then ASCII letters, digits, `_` and `-`. */
export function isRawFormat(value: string): boolean {
  if (value === '') return false
  for (let index = 0; index < value.length; index++) if (!isFormatChar(value.charCodeAt(index), index === 0)) return false
  return true
}

/** C2-H-186: a span whose `data-carve-raw` is read: a raw format name, only text inside, and no other attribute. */
export function isRawSpan(node: Html.Element): boolean {
  const format = attr(node, 'data-carve-raw')
  return node.tagName === 'span' && format !== undefined && isRawFormat(format) && node.attrs.length === 1 && content(node).every(isText)
}
