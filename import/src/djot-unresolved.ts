// carve-js#5909: djot.js renders a reference without a definition as a bare `<a>` or `<img>`, which loses the text the
// 0.1 importer kept; the C2-H-114 reference carriers give it back as a Carve reference with no definition.
import type { HTMLRenderer, Image, Link } from '@markup-carve/djot-importer'
import { foldLabel } from '../../src/ast-attributes.ts'
import { referenceHeadingKey } from '../../src/resolve.ts'
import { escaped } from '../../src/pair-marks.ts'
import { isAsciiPunctuation } from '../../src/unicode.ts'
import { holdsComment, unspellableKey } from './html-inline.ts'
import type { ImportDiagnostic } from './kit.ts'

// `suffix` is set when no label spells the key: Carve reads `[x][ ]` as text, so the brackets stay text around the label.
interface Reference { key: string, collapsed: boolean, suffix?: string, literal?: string, trailer?: string }
interface DjotNode {
  tag?: string, text?: string, reference?: string, children?: unknown, caption?: unknown
  attributes?: Record<string, string>
  pos?: { start: { offset: number }, end: { offset: number } }
}
interface Tags {
  renderTag: (tag: string, node: unknown, extra: Record<string, string>) => string
  inTags: (tag: string, node: unknown, newlines: number, extra: Record<string, string>) => string
}

function isDjotNode(value: object): value is DjotNode {
  return value !== null && typeof value === 'object' && 'tag' in value
}

/** Recover a full reference's authored key when djot.js doubled each brace-format opener in its parsed key. */
export function repairFullReferenceKeys(root: object, input: string): void {
  if (!/\]\[[^\]\n]*\{/u.test(input)) return
  for (const { node } of references(root)) {
    if (node.pos === undefined) continue
    const literal = input.slice(node.pos.start.offset, node.pos.end.offset + 1)
    const separator = literal.lastIndexOf('][')
    if (separator < 0 || literal.endsWith('][]')) continue
    const written = foldLabel(literal.slice(separator + 2, -1))
    if (node.reference?.replaceAll('{{', '{') === written) node.reference = written
  }
}

function pushChildren(children: DjotNode[], pending: unknown[], nextStarts: WeakMap<object, number>): void {
  for (let index = children.length - 1; index >= 0; index--) {
    const child = children[index]
    if (child?.tag === 'link' || child?.tag === 'image') {
      const next = children[index + 1]
      if (next?.pos !== undefined) nextStarts.set(child, next.pos.start.offset)
    }
    pending.push(child)
  }
}

function defined(root: object): (key: string) => boolean {
  const references = (Reflect.get(root, 'references') ?? {}) as Record<string, unknown>
  const auto = (Reflect.get(root, 'autoReferences') ?? {}) as Record<string, unknown>
  return key => Object.hasOwn(references, key) || (key !== '' && Object.hasOwn(auto, key))
}

function* references(root: object): Generator<{ node: DjotNode, nextStart: number | undefined }> {
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  const notes = footnotes !== null && typeof footnotes === 'object' ? Object.values(footnotes as Record<string, unknown>) : []
  const pending: unknown[] = [root, ...notes]
  const nextStarts = new WeakMap<object, number>()
  while (pending.length > 0) {
    const node = pending.pop() as DjotNode | null | undefined
    if (node === null || typeof node !== 'object') continue
    if ((node.tag === 'link' || node.tag === 'image') && typeof node.reference === 'string') {
      yield { node, nextStart: nextStarts.get(node) }
    }
    if (Array.isArray(node.children)) pushChildren(node.children as DjotNode[], pending, nextStarts)
    if (node.caption !== undefined) pending.push(node.caption)
  }
}

/** Index headings only until a requested text is found; later requests resume the same walk. */
function nativeHeadingTexts(root: object): (key: string) => boolean {
  const found = new Set<string>()
  const pending: unknown[] = [root]
  return key => {
    if (found.has(key)) return true
    while (pending.length > 0) {
      const node = pending.pop() as DjotNode | null | undefined
      if (node === null || typeof node !== 'object') continue
      if (Array.isArray(node.children)) for (let at = node.children.length - 1; at >= 0; at--) pending.push(node.children[at])
      if (node.tag !== 'heading') continue
      const text = foldLabel(plainText(node).replaceAll('\0', '�')).normalize('NFC')
      found.add(text)
      if (text === key) return true
    }
    return false
  }
}

function shadowed(key: string, headings: (key: string) => boolean): boolean {
  return headings(referenceHeadingKey(key.replaceAll('\0', '�')))
}

/** The alt text djot.js gives an image: its plain text, a line break as a newline. */
function plainText(node: DjotNode): string {
  if (typeof node.text === 'string') return node.text
  if (node.tag === 'soft_break' || node.tag === 'hard_break') return '\n'
  return Array.isArray(node.children) ? (node.children as DjotNode[]).map(plainText).join('') : ''
}

/** Escaped punctuation in a Djot note label remains visible in image alt text; plain note calls are omitted. */
export function djotNoteAltText(text: string): string {
  // Djot can put an escaped closing bracket outside the note node, leaving its backslash as the last text character.
  if (text.endsWith('\\')) return text
  for (let at = 0; at + 1 < text.length; at++) {
    if (text.charCodeAt(at) === 92 && isAsciiPunctuation(text.charCodeAt(at + 1))) return text
  }
  return ''
}

/** The alt text the importer writes for unresolved image references. */
function altText(node: DjotNode): string {
  if (node.tag === 'footnote_reference') return djotNoteAltText(node.text ?? '')
  if (typeof node.text === 'string') return node.text
  if (node.tag === 'soft_break' || node.tag === 'hard_break') return '\n'
  return Array.isArray(node.children) ? (node.children as DjotNode[]).map(altText).join('') : ''
}

/** Keep an authored Djot `alt` distinct from the label that becomes HTML's `alt`. */
export function imageForHtml<T extends DjotNode>(node: T, carrier: string): T {
  if (node.attributes?.alt === undefined) return node
  const attributes = Object.create(null) as Record<string, string>
  for (const [key, value] of Object.entries(node.attributes)) attributes[key === 'alt' ? carrier : key] = value
  return { ...node, attributes }
}

/** Whether the written form of `node` is unknown without source: `[x][]` and `[x][x]` parse alike. */
function ambiguous(node: DjotNode): boolean {
  return node.reference === '' || node.reference === foldLabel(plainText(node))
}

/** Whether an unresolved reference needs source positions to be spelled as written. */
export function needsSourcePositions(root: object, input: string): boolean {
  const known = defined(root)
  const bracedSuffix = /\]\[[^\]\n]*\{/u.test(input)
  let headings: ((key: string) => boolean) | undefined
  for (const { node } of references(root)) {
    if (known(node.reference!)) continue
    if (ambiguous(node) || unspellableKey(node.reference!)) return true
    // djot.js 0.3.2 can add an opening brace to a brace-formatted full-reference key.
    if (bracedSuffix) return true
    headings ??= nativeHeadingTexts(root)
    if (node.tag === 'link' && shadowed(node.reference!, headings)) return true
  }
  return false
}

/** The written key and form of a reference, from source positions when the tree has them. */
function spelling(node: DjotNode, input: string): Reference | undefined {
  if (node.pos === undefined) return ambiguous(node) ? undefined : { key: node.reference!, collapsed: false }
  const { start, end } = node.pos
  const collapsed = input[end.offset - 1] === '[' && !escaped(input, end.offset - 1)
  // Carve keys a collapsed link by its label as written and a collapsed image by its alt text.
  const label = node.tag === 'image' ? plainText(node) : input.slice(start.offset + 1, end.offset - 2)
  const key = collapsed ? foldLabel(label) : node.reference!
  if (key !== '') return { key, collapsed }
  // Carve reads `[x][ ]` as text, but attributes after it as a span.
  if (key.trim() !== '' || input[end.offset + 1] === '{') return undefined
  return { key, collapsed, suffix: input.slice(input.lastIndexOf('[', end.offset) - 1, end.offset + 1) }
}

/** Djot attaches attributes after a link's source position; as lost link text they stay literal. */
function attachedAttributes(node: DjotNode, input: string, nextStart?: number): string {
  if (node.attributes === undefined || node.pos === undefined) return ''
  let at = node.pos.end.offset + 1
  const start = at
  while (at < (nextStart ?? input.length) && input[at] === '{') {
    const end = attributeEnd(input, at, nextStart ?? input.length)
    if (end === undefined) break
    at = end + 1
  }
  return input.slice(start, at)
}

function attributeEnd(input: string, open: number, limit: number): number | undefined {
  let quoted = false
  let comment = false
  for (let at = open + 1; at < limit; at++) {
    const ch = input[at]
    if (quoted && ch === '\\') at++
    else if (comment && ch === '}') return at
    else if (comment) comment = ch !== '%'
    else if (ch === '"') quoted = !quoted
    else if (!quoted && ch === '%') comment = true
    else if (!quoted && ch === '{') return undefined
    else if (!quoted && ch === '}') return at
  }
  return undefined
}

function markShadowedSpelling(node: DjotNode, reference: Reference, input: string,
  headings: (key: string) => boolean, nextStart?: number): void {
  // The writer respells a collapsed label's formatting, so its lookup text follows the label's Djot children.
  const key = reference.collapsed ? plainText(node) : reference.key
  if (!shadowed(key, headings) || node.pos === undefined) return
  reference.literal = input.slice(node.pos.start.offset, node.pos.end.offset + 1)
  reference.trailer = attachedAttributes(node, input, nextStart)
}

/** The outer label ends after its last parsed child, including nested links and verbatim spans. */
function outerReferenceSeparator(node: DjotNode, input: string): number {
  if (node.pos === undefined) return -1
  const children = Array.isArray(node.children) ? node.children.filter(isDjotNode) : []
  for (let at = (children.at(-1)?.pos?.end.offset ?? node.pos.start.offset) + 1; at < node.pos.end.offset; at++) {
    if (input[at] === '\\') { at++; continue }
    if (input[at] === '{') {
      const end = attributeEnd(input, at, node.pos.end.offset)
      if (end !== undefined) { at = end; continue }
    }
    if (input[at] === ']' && input[at + 1] === '[') return at
  }
  return -1
}

/** Preserve only escapes in nested destinations; Djot decodes escapes elsewhere in a reference key. */
function referenceEscapePrefix(depth: number, next: string): boolean {
  return depth > 0 || !/[!-/:-@[-`{-~]/u.test(next)
}

function destinationDepth(ch: string, depth: number): number {
  if (ch === '(' && depth > 0) return depth + 1
  if (ch === ')' && depth > 0) return depth - 1
  return depth
}

function destinationStep(ch: string, previous: string, depth: number, title: string | null): { depth: number; title: string | null } {
  if (title !== null) return { depth, title: ch === title ? null : title }
  if (depth === 1 && (ch === '"' || ch === "'") && /\s/u.test(previous)) return { depth, title: ch }
  return { depth: destinationDepth(ch, depth), title }
}

function authoredReferenceEscape(next: string, depth: number, title: string | null): { text: string; preserved: boolean } {
  const preserved = depth > 0 && title === null
  return { text: `${referenceEscapePrefix(preserved ? depth : 0, next) ? '\\' : ''}${next}`, preserved }
}

function authoredDestinationSuffix(source: string): string | undefined {
  let destination = 0
  let title: string | null = null
  let preserved = false
  let suffix = ''
  for (let at = 0; at < source.length; at++) {
    const ch = source[at] ?? ''
    if (ch === '\\' && at + 1 < source.length) {
      const escaped = authoredReferenceEscape(source[++at] ?? '', destination, title)
      suffix += escaped.text
      preserved ||= escaped.preserved
    } else if (ch === ']' && source[at + 1] === '(') {
      destination = 1
      title = null
      suffix += ']('
      at++
    } else {
      const state = destinationStep(ch, source[at - 1] ?? '', destination, title)
      destination = state.depth
      title = state.title
      suffix += ch
    }
  }
  return preserved ? suffix : undefined
}

/** C2-I-077: where no Carve label holds the key, the brackets stay text. */
function keepBrackets(node: DjotNode, reference: Reference, input: string, nextStart?: number): void {
  if (reference.collapsed ? node.tag === 'image' || !holdsComment(reference.key) : !unspellableKey(reference.key)) return
  const separator = outerReferenceSeparator(node, input)
  const authored = separator < 0 || node.pos === undefined ? undefined
    : authoredDestinationSuffix(input.slice(separator, node.pos.end.offset + 1))
  const suffix = authored ?? `][${reference.collapsed ? '' : reference.key}]`
  reference.suffix = suffix + attachedAttributes(node, input, nextStart)
}

function reportUnresolvedLoss(node: DjotNode, carried: boolean, losses: ImportDiagnostic[], reference: Reference | undefined): void {
  if (node.tag === 'image' && !carried) return
  // Djot reads a link-shaped key in an unresolved full reference as text; there is no link element to lose.
  if (node.tag === 'link' && reference?.suffix !== undefined && /\[[^\]\n]+\]\([^)\n]+\)/u.test(node.reference ?? '')) return
  losses.push({ code: 'structure-unspellable', severity: 'warning', channel: 'render-loss', foreignType: 'djot',
    message: node.tag === 'image' ? 'An unresolved Djot image reference loses its image element.'
      : 'An unresolved Djot reference loses its link element.' })
}

/** The key and form of every unresolved reference that Carve can spell. */
export function unresolvedReferences(root: object, input: string, losses: ImportDiagnostic[]): WeakMap<object, Reference> {
  const known = defined(root)
  const found = new WeakMap<object, Reference>()
  let headings: ((key: string) => boolean) | undefined
  for (const { node, nextStart } of references(root)) {
    if (known(node.reference!)) continue
    const reference = spelling(node, input)
    if (reference !== undefined) keepBrackets(node, reference, input, nextStart)
    const carried = reference !== undefined && (reference.suffix !== undefined || foldLabel(reference.key) === reference.key)
    reportUnresolvedLoss(node, carried, losses, reference)
    if (carried && reference !== undefined) {
      if (node.tag === 'link') {
        headings ??= nativeHeadingTexts(root)
        markShadowedSpelling(node, reference, input, headings, nextStart)
      }
      found.set(node, reference)
    }
  }
  return found
}

/** Literal markup from an unresolved media reference contributes text to an enclosing comment. */
export function unresolvedMediaRendersText(found: WeakMap<object, Reference> | undefined, node: Link | Image): boolean {
  const reference = found?.get(node)
  return reference?.literal !== undefined || reference?.suffix !== undefined
}

/** The carrier markup of an unresolved reference, or undefined to render `node` as djot.js does. */
function unresolvedReferenceHtml(
  node: object, renderer: HTMLRenderer, found: WeakMap<object, Reference>, altCarrier: string,
): string | undefined {
  const reference = found.get(node)
  if (reference === undefined) return undefined
  const tags = renderer as unknown as Tags
  if (reference.literal !== undefined) {
    const suffix = reference.literal.slice(reference.literal.lastIndexOf(']['))
    const label = renderer.renderChildren(node as Parameters<HTMLRenderer['renderChildren']>[0])
    return `[${label}${renderer.escape(suffix + (reference.trailer ?? ''))}`
  }
  if (reference.suffix !== undefined) {
    const label = (node as DjotNode).tag === 'image'
      ? `![${renderer.escape(altText(node as DjotNode))}`
      : `[${renderer.renderChildren(node as Parameters<HTMLRenderer['renderChildren']>[0])}`
    return `${label}${renderer.escape(reference.suffix)}`
  }
  const extra: Record<string, string> = { 'data-carve-ref': reference.key }
  if (reference.collapsed) extra['data-carve-ref-collapsed'] = ''
  return (node as DjotNode).tag === 'image'
    ? tags.renderTag('img', imageForHtml(node as DjotNode, altCarrier), { alt: altText(node as DjotNode), ...extra })
    : tags.inTags('a', node, 0, extra)
}

/** Renderer overrides that write the unresolved references in `found` as carriers. */
export function unresolvedReferenceOverrides(found: WeakMap<object, Reference> | undefined, altCarrier: string): {
  link?: (node: Link, renderer: HTMLRenderer) => string, image?: (node: Image, renderer: HTMLRenderer) => string
} {
  if (found === undefined) return {}
  const render = (node: Link | Image, renderer: HTMLRenderer): string =>
    unresolvedReferenceHtml(node, renderer, found, altCarrier) ?? renderer.renderAstNodeDefault(node)
  return { link: render, image: render }
}
