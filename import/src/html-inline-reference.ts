// HTML links, images and reference carrier readback.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import {
  type Block, type DocumentNode, foldLabel, type Inline, type LinkReferenceDefinitionNode, parse, type ParagraphNode,
  writeWithDiagnostics,
} from '../../src/index.ts'
import { writerHasLoss } from '../../src/write.ts'
import { at, attr, attrs, has, ignoredCarrier, oneLine, report, type HtmlContext } from './html-dom.ts'
import { altLines, coalesce, isBlockImage, paragraph, safeUrl, spelledUrl, text, withDestination } from './kit.ts'
import { FALLBACK_SPANS, normalizeBreaks } from './html-inline-whitespace.ts'
import { definitionAttrs, ownAttrs, withDefinitionAttrs, withGiven } from './html-reference-attrs.ts'

const LINK_FORMS = ['data-carve-ref', 'data-carve-autolink', 'data-carve-xref']

/** C2-H-185: a reference, an autolink and a cross-reference exclude each other. */
export function linkForms(node: Html.Element): string[] {
  return LINK_FORMS.filter(name => has(node, name))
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
  context.definitions.set(key, withDefinitionAttrs({ type: 'link_reference_definition', key, namespace: 'link', href,
    ...(tooltip !== undefined ? { tooltip } : {}) }, context))
}

/** C2-H-192: a later element of a key resolves through the definition, so its own destination is not read. */
function resolvedUrl(context: HtmlContext, key: string | undefined, url: string | undefined): string | undefined {
  return key === undefined || url === undefined ? url : context.definitions.get(key)?.href ?? url
}

/** The element of each link or image whose collapsed or shortcut form `readsBack` still has to test. */
const REFERENCE_FORMS = new WeakMap<object, Html.Element>()

/** The element of each link or image whose key fits no definition label. */
const BRACKET_KEYS = new WeakMap<object, Html.Element>()

/** Keep the source element when a line-preserving container copies an inline node. */
export function copyReferenceSource(original: object, copy: object): void {
  for (const map of [REFERENCE_FORMS, BRACKET_KEYS]) {
    const element = map.get(original)
    if (element !== undefined) map.set(copy, element)
  }
}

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
  if (parent === undefined || !('type' in parent) || parent.type !== 'paragraph' ||
    !('children' in parent) || !Array.isArray(parent.children) ||
    ('role' in parent && parent.role !== undefined)) return false
  return parent.children.length === 1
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
  if (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined) return false
  if (node.refForm === 'shortcut' && !defined.has(node.key ?? '')) return false
  const label = node.type === 'image' ? node.alt : exactLabel(node.children)
  return label !== undefined && (node.type !== 'image' || PLAIN_LABEL.test(label)) &&
    (label === node.key || foldLabel(label) === node.key)
}

/** C2-H-185: the reference as written, with its own attributes, since an attribute block can make it a span. */
function probeOf(node: Reference): Inline {
  const { key = '', refForm = 'full' } = node
  const own = { ...(node.attrs ? { attrs: node.attrs } : {}), ...(node.lang ? { lang: node.lang } : {}),
    ...(node.dir ? { dir: node.dir } : {}) }
  return node.type === 'image'
    ? { type: 'image', ...(node.alt !== undefined ? { alt: node.alt } : {}), key, namespace: 'link', refForm, ...own }
    : { type: 'link', children: node.children, key, namespace: 'link', refForm, ...own }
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
  const definitions = [...defined].map((key): LinkReferenceDefinitionNode => ({
    type: 'link_reference_definition', key, namespace: 'link', href: '/',
  }))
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

/** The figure that supplied a captioned image, for a later nested-group repair report. */
function owningFigure(element: Html.Element): Html.Element {
  let owner: Html.Element | null = element
  while (owner !== null) {
    if (owner.tagName === 'figure') return owner
    const parent: Html.ParentNode | null = owner.parentNode
    owner = parent !== null && 'tagName' in parent ? parent : null
  }
  return element
}

function registerFallbackGroup(block: Block, element: Html.Element, context: HtmlContext): void {
  if (block.type !== 'figure_group') return
  context.figureGroups ??= new Map()
  context.figureGroups.set(block, owningFigure(element))
}

/** A denied reference image no longer gives its paragraph the shape of a block image. */
function repairFallbackImageParent(parent: object, element: Html.Element, context: HtmlContext): void {
  if (!('type' in parent) || parent.type !== 'paragraph' || !('role' in parent) || parent.role !== 'image') return
  const paragraph = parent as ParagraphNode
  if (isBlockImage(paragraph.children)) return
  if (paragraph.caption !== undefined) {
    Object.assign(paragraph, { type: 'figure_group', children: [{ type: 'paragraph', children: paragraph.children }] })
    registerFallbackGroup(paragraph, element, context)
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
      const element = value.map(item => unwrapped.get(item)).find(candidate => candidate !== undefined)
      if (element !== undefined) repairFallbackImageParent(parent, element, context)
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

export function htmlLink(node: Html.Element, children: Inline[], context: HtmlContext): Inline[] {
  const href = attr(node, 'href')
  const url = href === undefined ? undefined : safeUrl(context, node.tagName, href, ...at(node))
  const ref = reference(node, context, children)
  // C2-H-198: a heading id can hold whitespace, so `#ID` stays as written until `rebuiltDefinitions` has looked it up.
  const own = ref !== undefined && href?.startsWith('#') === true ? href : url
  // C2-M-051: a link that falls back to a span keeps its `title` as an attribute of the span.
  const span = url === undefined && ref === undefined
  const mapped = attrs(context, node, span ? ['href'] : ['href', 'title'])
  const given = ref === undefined ? undefined : definitionAttrs(node, ref.key, mapped, context)
  if (ref !== undefined) define(context, ref.key, own, node)
  const safe = resolvedUrl(context, ref?.key, own)
  // C2-H-141: the title of a reference is that of its definition, which HTML does not keep apart.
  const tooltip = ref === undefined && !span ? linkTitle(node, context) : undefined
  return formed(withGiven(withDestination({ type: 'link', children, ...(safe !== undefined ? { href: safe } : {}),
    ...(tooltip !== undefined ? { tooltip } : {}), ...(ref ? { key: ref.key, namespace: 'link' as const, refForm: ref.refForm } : {}),
    ...ownAttrs(mapped, given) }), given), node, context)
}

export function htmlImage(node: Html.Element, context: HtmlContext): Inline[] {
  const src = attr(node, 'src')
  const own = src === undefined ? undefined : safeUrl(context, node.tagName, src, ...at(node))
  const long = attr(node, 'longdesc')
  const longSafe = long === undefined ? undefined : safeUrl(context, node.tagName, long, ...at(node))
  const ref = reference(node, context, attr(node, 'alt'))
  const mapped = attrs(context, node, ['src', 'alt', 'title', 'longdesc'])
  const given = ref === undefined ? undefined : definitionAttrs(node, ref.key, mapped, context)
  if (ref !== undefined) define(context, ref.key, own, node)
  const safe = resolvedUrl(context, ref?.key, own)
  // C2-M-050: an absent `src` keeps the image; only a denied one falls back to its alt text (C2-M-051).
  if (src !== undefined && safe === undefined && ref === undefined) return deniedImage(node, context, longSafe !== undefined)
  const longDescription = longSafe !== undefined ? [paragraph([{ type: 'link' as const, href: longSafe,
    children: [text(longSafe)] }])] : undefined
  const tooltip = ref === undefined ? linkTitle(node, context) : undefined
  return formed(withGiven([{ type: 'image', ...(safe !== undefined ? { src: safe } : {}), ...spelledAlt(node, context),
    ...(tooltip !== undefined ? { tooltip } : {}), ...(ref ? { key: ref.key, namespace: 'link' as const, refForm: ref.refForm } : {}),
    ...(longDescription ? { longDescription } : {}), ...ownAttrs(mapped, given) }], given), node, context)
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
export function deniedImage(node: Html.Element, context: HtmlContext, longAllowed: boolean): Inline[] {
  const dropped = longAllowed ? ['src', 'alt'] : ['src', 'alt', 'longdesc']
  const fallback = withDestination({ type: 'image', ...imageAlt(node), ...attrs(context, node, dropped) })
  for (const child of fallback) {
    if (child.type !== 'span') continue
    child.children = normalizeBreaks(child.children, node, context)
    FALLBACK_SPANS.add(child)
  }
  return fallback
}
