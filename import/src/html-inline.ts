// Inline HTML to Carve inline nodes: foreign markup, and the elements and carriers of a 0.2 render (C2-H-072 to C2-H-101).
import { droppedMark, inlineSnippet } from './html-snippets.ts'
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { foldLabel, type Inline, type RubyPairNode } from '../../src/index.ts'
import {
  attr, attrs, classList, content, elements, has, ignoredCarrier, isComment, isElement, isText, oneLine, plain,
  renamedKeys, report, withoutClasses, withoutKeys, isRawFormat, isRawSpan, type HtmlContext, type NoteEntry,
} from './html-dom.ts'
import { isRangeEnd, rangedComment } from './html-ranged-comment.ts'
import { isAuthoredMarkup, isBacklink, isNoteRef, noteHref } from './html-notes.ts'
import { codeValue, dropElement, isBlockElement, isOrphan, keepsRaw, rawValue, treatment } from './html-elements.ts'
import {
  coalesce, ImportLimitError, isKey, lineEdges, softText,
} from './kit.ts'
import { append } from '../../src/append.ts'
import { copyCost } from '../../src/snippet-expand.ts'
import {
  BREAK_SOURCES, coalesceWithSources, normalizeBreaks, sourced, trimInlineEdges,
} from './html-inline-whitespace.ts'
import { copyReferenceSource, htmlImage, htmlLink, linkForms } from './html-inline-reference.ts'
import { reportStrayCarrier } from './html-reference-attrs.ts'

export {
  collapseBreaks, coalesceWithSources, dropEdgeBreak, dropRenderBreak, normalizeBreaks, reportDroppedBreak,
  stanzaTail, trimEdges, trimInlineEdges, trimStanzaEnd,
} from './html-inline-whitespace.ts'
export {
  holdsComment, htmlImage, inlineBracketKeys, spellReferenceForms, unspellableKey, unspelledReferences,
} from './html-inline-reference.ts'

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
  copyReferenceSource(item, copy)
  return copy
}

function chargeNode(context: HtmlContext): void {
  const budget = context.nodeBudget
  if (budget !== undefined && ++budget.count > budget.limit) throw new ImportLimitError('maxNodes', budget.limit)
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
    case 'code': return [{ type: 'code', value: codeValue(node, context, ' '), ...attrs(context, node) }]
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
    : [{ type: 'footnote_ref', key: footnoteKey(noteHref(anchor, context) ?? ''), namespace: 'footnote' }]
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
  const href = noteHref(node, context) ?? ''
  const note = context.notes.get(href.startsWith('#') ? href.slice(1) : href)
  // C2-M-062: naming no note, with no fragment or one that is empty once the prefixes are cut, it is a link.
  const hash = href.indexOf('#')
  if (note === undefined && (hash < 0 || footnoteKey(href.slice(hash + 1)) === '')) return undefined
  if (droppedMark(node, context)) return []
  const label = attr(node, 'data-carve-footnote-label')
  const generated = isGeneratedRefId(attr(node, 'id'), href, plain(node))
  const mapped = attrs(context, node, [...(generated ? ['id'] : []), 'href', 'role', 'data-footnote-ref',
    'data-carve-footnote-label', 'data-carve-snippet-mark'])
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

function anchorCarrier(node: Html.Element, context: HtmlContext): Inline[] | undefined {
  const forms = linkForms(node)
  if (forms.length > 1) {
    for (const name of forms.filter(form => form !== 'data-carve-ref')) ignoredCarrier(context, node, name, 'the link has one form')
    return undefined
  }
  if (forms[0] !== 'data-carve-autolink' && forms[0] !== 'data-carve-xref') return undefined
  reportStrayCarrier(node, context)
  return forms[0] === 'data-carve-autolink' ? autolink(node, context) : xref(node, context)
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
