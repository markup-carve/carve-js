// The inline elements of C2-H-072 to C2-H-101.
import { pushAll } from './arrays.ts'
import {
  type AbbreviationNode, type Attrs, type AutolinkNode, type CaptionNumberNode, type FootnoteRefNode, type ImageNode,
  type Inline, type InlineExtensionNode, type InlineFootnoteNode, type InlineParent, isBreak, type LinkNode,
  type LinkReferenceDefinitionNode, type LiteralInlineNode, type MathNode, type MentionNode, type Node, type NodeOfType,
  type RawInlineNode, type RubyNode, type SpanNode, type SymbolNode, type TagNode, type XrefNode,
} from './ast.ts'
import {
  attributeBlockText, attributes, carriesAttributes, deniesUrl, destination, escapeAttribute, escapeCarrierText, escapeText,
  escapeTextNode, isDenied, keyValue, loss, type ExtensionContent, type Pair, type Render, snippetCarriers, type TagParts,
} from './html-attributes.ts'
import { inlinesText, type XrefTexts } from './profile.ts'
import { quotedGlyph } from './ast-text.ts'
import { socialUrl } from './social.ts'
import { deferredOutput } from './html-placement.ts'
import { drawDerivedText } from './derived-text.ts'
import { renderDestination, rendererOrigin, unresolveFallback, unresolvedFallback } from './resolve-extension.ts'
import { xrefDisplayText } from './resolve.ts'
import { utf8Length } from './positions.ts'
import { verseLeadTextIndex, verseSpacing } from './verse.ts'
import { SNIPPET_CARRIERS, SNIPPET_MARKS } from './snippet-marks.ts'
import { frozenHeadingUse } from './extensions/navigation/common.ts'

/** A parent yields its next slot and resumes with that slot's HTML. */
type Slot = readonly Inline[] | ExtensionContent
type ParentWriter = Generator<Slot, string, string>
type InlineWriter = (node: InlineParent, r: Render) => ParentWriter
type InlineWriters = { [T in keyof NodeOfType]?: ((node: NodeOfType[T], r: Render) => string | ParentWriter) |
  (T extends NodeOfType['comment' | 'snippet_use']['type'] ? null : never) }
type RequiredInlineWriters = { [T in Inline['type']]-?: Exclude<InlineWriters[T], undefined> }


/** A space or tab only text, which a comment-only line may hold beside its comments. */
function isBlank(value: string): boolean {
  for (let p = 0; p < value.length; p++) {
    const code = value.charCodeAt(p)
    if (code !== 0x20 && code !== 0x09) return false
  }
  return true
}

/**
 * Whether the line that starts beside `from` and runs in the direction `step` holds only comments and spaces, with
 * at least one comment. `atEnd` asks in addition that the line ends the content and not at a break. In the
 * children of an inline node (`nested`) the line runs on past the list, where it holds the markup of the node.
 */
function isCommentOnlyLine(nodes: readonly Inline[], from: number, step: number, atEnd: boolean, nested: boolean): boolean {
  let comment = false
  let at = from
  for (; at >= 0 && at < nodes.length; at += step) {
    const node = nodes[at]!
    if (node.type === 'comment') comment = true
    else if (isBreak(node)) return comment && !atEnd
    else if (node.type !== 'text' || !isBlank(node.value)) return false
  }
  return comment && !nested
}

/**
 * C2-H-069: a comment-only line takes one line break around it with it: the one behind it, or the one before it
 * when the content ends with the comment. Each line is read at most twice, from the break on either side.
 */
export function isSkippedBreak(nodes: readonly Inline[], at: number, nested: boolean): boolean {
  return isCommentOnlyLine(nodes, at - 1, -1, false, nested) || isCommentOnlyLine(nodes, at + 1, 1, true, nested)
}

function writeOwn<T extends keyof NodeOfType>(r: Render, type: T, node: NodeOfType[T]): string | ParentWriter | undefined {
  return WRITERS[type]?.(node, r)
}

interface InlineList {
  nodes: readonly Inline[]
  at: number
  out: string
  hasComments?: boolean
  lead: number
  nested: boolean
}

interface InlineFrame {
  list: InlineList
  writer: ParentWriter
  bidi: boolean
}

/** Resume each parent only after its children, including copies spanning many inline contents (C2-N-091). */
class InlineSequence {
  private readonly stack: InlineFrame[] = []
  private list: InlineList

  constructor(r: Render, nodes: readonly Inline[]) {
    this.list = this.content(r, nodes)
  }

  private content(r: Render, nodes: readonly Inline[]): InlineList {
    return { nodes, at: 0, out: '', nested: false, lead: r.verse ? verseLeadTextIndex(nodes) : -1 }
  }

  private accept(r: Render, writer: ParentWriter, result: IteratorResult<Slot, string>): void {
    if (result.done) { this.list.out += result.value; return }
    this.stack.push({ list: this.list, writer, bidi: r.bidi })
    const slot = result.value
    if ('content' in slot) {
      r.bidi = true
      this.list = this.content(r, slot.content)
    } else this.list = { nodes: slot, at: 0, out: '', nested: true, lead: -1 }
  }

  /** Let a renderer catch errors in its content and restore its checkpoint (C2-X-050). */
  private unwind(r: Render, error: Error): void {
    for (let frame = this.stack.pop(); frame !== undefined; frame = this.stack.pop()) {
      this.list = frame.list
      r.bidi = frame.bidi
      try { this.accept(r, frame.writer, frame.writer.throw(error)); return }
      catch (cause) { error = cause instanceof Error ? cause : new Error(String(cause)) }
    }
    throw error
  }

  /** Stay in the current list until a writer needs another slot. Only then does the list need its position and output. */
  private writeList(r: Render, list: InlineList): void {
    const { nodes, lead, nested } = list
    let { at, out } = list
    // Match render's completion check even for malformed slots from an extension (C2-X-050).
    for (; at !== nodes.length; at++) {
      const node = nodes[at]!
      const type = node.type
      if (type === 'text') {
        out += r.verse ? verseText(r, node.value, at === lead) : escapeTextNode(r, node.value)
        continue
      }
      if (type === 'soft_break' || type === 'hard_break') {
        list.hasComments ??= nodes.some(child => child.type === 'comment')
        if (list.hasComments && isSkippedBreak(nodes, at, nested)) continue
      }
      const value = writeOwn(r, type, node) ?? ''
      if (typeof value === 'string') out += value
      else {
        list.at = at + 1
        list.out = out
        return this.accept(r, value, value.next())
      }
    }
    list.at = at
    list.out = out
  }

  private resume(r: Render, parent: InlineFrame, html: string): void {
    this.list = parent.list
    r.bidi = parent.bidi
    this.accept(r, parent.writer, parent.writer.next(html))
  }

  render(r: Render): string {
    for (;;) {
      const list = this.list
      try {
        if (list.at === list.nodes.length) {
          const parent = this.stack.pop()
          if (parent === undefined) return list.out
          this.resume(r, parent, list.out)
        } else this.writeList(r, list)
      } catch (error) {
        this.unwind(r, error instanceof Error ? error : new Error(String(error)))
      }
    }
  }
}

/**
 * C2-H-043: the text of a line of a line block, with its spaces and tabs written by `verseSpacing`.
 * `lead`: the node is the line's first child.
 */
function verseText(r: Render, text: string, lead: boolean): string {
  return verseSpacing(text, lead, '&nbsp;', (part) => escapeTextNode(r, part))
}

/** A text-only slot needs neither a saved parent nor its own list cursor. */
function singleText(r: Render, nodes: readonly Inline[]): string | undefined {
  const first = nodes[0]
  return nodes.length === 1 && first?.type === 'text' && !r.verse ? escapeTextNode(r, first.value) : undefined
}

export function inlineHtml(r: Render, nodes: readonly Inline[]): string {
  return singleText(r, nodes) ?? new InlineSequence(r, nodes).render(r)
}

function element(name: string, parts: TagParts = {}): InlineWriter {
  return function* (node, r) {
    const attrs = parts.base === undefined && !carriesAttributes(r, node) ? '' : attributes(r, node, parts)
    const html = singleText(r, node.children) ?? (yield node.children)
    return `<${name}${attrs}>${html}</${name}>`
  }
}

const SPAN = element('span')

function authoredKey(node: Node, name: string): string | undefined {
  return node.attrs?.keyValues?.find(([key]) => key.toLowerCase() === name)?.[1]
}

/** A copy of `node` without the keys `names`, which an element takes as its name; they match in lower case only (C2-H-075). */
function withoutKeys<N extends Node>(node: N, names: string[], caseInsensitive = false): N {
  const keyValues = (node.attrs?.keyValues ?? []).filter(([key]) => !names.includes(caseInsensitive ? key.toLowerCase() : key))
  return { ...node, attrs: { ...node.attrs, keyValues } }
}

const INSERT_REVISION_KEYS = ['author']
const COMMENT_REVISION_KEYS = ['author', 'datetime']

/** C2-H-210: a copy of `node` whose revision keys `names` are written as `data-` attributes, in place; an authored one wins (C2-H-013). */
function withRevisionKeys<N extends Node>(node: N, names: readonly string[]): N {
  const keyValues = node.attrs?.keyValues
  if (keyValues === undefined || !keyValues.some(([key]) => names.includes(key))) return node
  const authored = new Set(keyValues.map(([key]) => key.toLowerCase()))
  const mapped: [string, string][] = []
  for (const [key, value] of keyValues) {
    if (!names.includes(key)) mapped.push([key, value])
    else if (!authored.has(`data-${key}`)) mapped.push([`data-${key}`, value])
  }
  return { ...node, attrs: { ...node.attrs, keyValues: mapped } }
}

function revisionElement(name: string): InlineWriter {
  return function* (node, r) {
    const attrs = attributes(r, withRevisionKeys(node, INSERT_REVISION_KEYS), {})
    const html = singleText(r, node.children) ?? (yield node.children)
    return `<${name}${attrs}>${html}</${name}>`
  }
}

/** C2-H-075: a span with the key `abbr`, `time` or `kbd` is that element; several nest, and the rest goes on the outermost. */
function* span(node: SpanNode, r: Render): ParentWriter {
  if (node.attrs?.keyValues === undefined) return yield* SPAN(node, r)
  const found: (readonly [string, string | null, string])[] = []
  for (const [key, target] of r.settings.semanticKeys) {
    const value = node.attrs.keyValues.find(([name]) => name === key)?.[1]
    if (value !== undefined) found.push([key, target, value])
  }
  const quote = found[found.length - 1]?.[0] === 'q'
  const citation = quote ? found.find(([key, , value]) => key === 'cite' && value !== '')?.[2] : undefined
  if (citation !== undefined) found.splice(found.findIndex(([key]) => key === 'cite'), 1)
  const first = found[0]
  if (first === undefined) return yield* SPAN(node, r)
  const abbr = first[0] === 'abbr'
  if (abbr) r.abbrDepth++
  let html = yield node.children
  if (abbr) r.abbrDepth--
  const consumed = found.map(([key]) => key)
  if (citation !== undefined) consumed.push('cite')
  const rest = withoutKeys(node, consumed)
  found.forEach(([key, target, value], index) => {
    const outermost = index === found.length - 1
    // An authored `title` or `datetime` wins over the derived one.
    const derived: [string, string][] = key === 'q' && citation !== undefined ? [['cite', citation]] :
      target === null || value === '' || (outermost && authoredKey(node, target) !== undefined) ? [] : [[target, value]]
    html = `<${key}${attributes(r, outermost ? rest : null, { derived, origin: node })}>${html}</${key}>`
  })
  return html
}

/**
 * C2-H-141: the attributes of a link definition merge into a reference that resolves through it; the reference wins.
 * C2-H-020 merges those of a block image's paragraph the same way.
 */
export function mergedAttrs(own: Attrs, from: Attrs): Attrs {
  const ownKeyValues = own.keyValues ?? []
  const ownNames = new Set(ownKeyValues.map(([name]) => name.toLowerCase()))
  const keyValues = (from.keyValues ?? []).filter(([key]) => !ownNames.has(key.toLowerCase()))
  const attrs: Attrs = { classes: [...(from.classes ?? []), ...(own.classes ?? [])], keyValues: [...keyValues, ...ownKeyValues] }
  const id = own.id ?? from.id
  if (id !== undefined) attrs.id = id
  return attrs
}

function withDefinition<N extends LinkNode | ImageNode>(node: N, definition: LinkReferenceDefinitionNode | undefined): N {
  if (definition?.attrs === undefined && definition?.lang === undefined) return node
  const attrs = mergedAttrs(node.attrs ?? {}, definition.attrs ?? {})
  const lang = node.lang ?? definition.lang
  return lang === undefined ? { ...node, attrs } : { ...node, attrs, lang }
}

/** C2-H-085: the label part of an unresolved reference, written from its key. */
function unresolvedLabel(node: LinkNode | ImageNode, key: string): string {
  const label = node.refForm === 'shortcut' ? '' : node.refForm === 'collapsed' ? '[]' : `[${key}]`
  return escapeText(`${label}${attributeBlockText(node)}`)
}

function referenceCarriers(r: Render, node: LinkNode | ImageNode, key: string | undefined,
  definition: LinkReferenceDefinitionNode | undefined): Pair[] {
  if (!r.settings.roundtrip || key === undefined) return []
  const carriers: Pair[] = [['data-carve-ref', key]]
  if (node.refForm === 'collapsed') carriers.push(['data-carve-ref-collapsed', null])
  if (node.refForm === 'shortcut') carriers.push(['data-carve-ref-shortcut', null])
  // C2-H-224: what the definition merged in, so an import can give it back to the definition.
  const merged = definition === undefined ? '' : attributeBlockText(definition)
  if (merged !== '') carriers.push(['data-carve-ref-attrs', merged])
  return carriers
}

/**
 * C2-H-167: the one `rel` of a link, before the id: the authored words that pass C2-H-161, then the
 * words of the profile that are not among them. No word, no attribute. Returns the node without its `rel` key.
 */
function withRel<N extends Node>(r: Render, node: N, structural: Pair[]): N {
  const authored = authoredKey(node, 'rel')
  if (authored === undefined && r.linkRel === '') return node
  const words = authored === undefined ? [] : keyValue('rel', authored).split(/[\t\n\f\r ]+/).filter((word) => word !== '')
  for (const word of r.linkRel.split(' ')) if (word !== '' && !words.includes(word)) words.push(word)
  if (words.length > 0) structural.push(['rel', words.join(' ')])
  return authored === undefined ? node : withoutKeys(node, ['rel'], true)
}

/** C2-N-054: a reference in an included file takes the definition resolution chose for it. */
function definitionFor(r: Render, node: LinkNode | ImageNode, key: string | undefined): LinkReferenceDefinitionNode | undefined {
  if (key === undefined) return undefined
  return r.resolution.definitionOf.get(rendererOrigin(node)) ?? r.resolution.definitions.get(key)
}

/** C2-H-163, C2-H-165: under `comment` a link the policy denies is the plain text of its children, and no `<a>`. */
function isDroppedLink(r: Render, href: string, node: Node): boolean {
  return r.settings.profile === 'comment' && isDenied(r, href, node)
}

/** C2-H-177: a reference with no target, or one that resolved to a heading the profile degraded, is written unresolved. */
function isUnresolvedLink(r: Render, href: string | undefined, definition: object | undefined): boolean {
  return href === undefined || (definition === undefined && r.resolution.goneTargets?.has(href) === true)
}

/**
 * C2-H-163, C2-H-165: whether `node`, standing outside any link, is written as the plain text of its children under
 * `comment` and that text is empty. Nothing is reported.
 */
export function isEmptyDroppedLink(r: Render, node: LinkNode): boolean {
  if (r.settings.profile !== 'comment') return false
  const key = node.key
  const href = key === undefined ? node.href : renderDestination(node).href
  if (key !== undefined && isUnresolvedLink(r, href, definitionFor(r, node, key))) return false
  return deniesUrl(r, href ?? '') && inlinesText(node.children, displayTexts(r)) === ''
}

/** C2-H-165: a link written as text writes each cross-reference as its link text, in the form `xrefDisplay` selects. */
function displayTexts(r: Render): XrefTexts {
  return { get: (node) => (node.type === 'xref' ? xrefDisplayText(r.resolution, node, r.settings.xrefDisplay) : undefined) }
}

/** C2-H-165: render plain inline content with the same cross-reference display and budget as a link. */
export function degradedInlines(r: Render, nodes: readonly Inline[]): string {
  const later = deferredOutput(r)
  // Resolve the spelling while the renderer's fallback is active. Only the
  // budget decision for an actual cross-reference waits for output order.
  const charge = (xref: XrefNode, text: string): boolean | string => {
    const escaped = escapeText(text)
    return later ? later.add(() => xrefLabel(r, xref, escaped, undefined)) : drawDerivedText(r, xref, escaped)
  }
  return escapeText(inlinesText(nodes, displayTexts(r), r.settings.smartTypography, charge))
}

function link(node: LinkNode, r: Render): ParentWriter {
  const writer = r.resolution.goneTargets !== undefined && node.data !== undefined ? profileLink(node, r) : linkHtml(node, r)
  return r.settings.roundtrip && SNIPPET_CARRIERS.has(node) ? carrierLink(node, writer) : writer
}

/** C2-H-215: a link with no `<a>` puts the carriers of its use on a span. */
function* carrierLink(node: LinkNode, writer: ParentWriter): ParentWriter {
  const html = yield* writer
  return html.startsWith('<a ') ? html : `<span${snippetCarriers(node)}>${html}</span>`
}

/** The original spelling of a heading use frozen by a document transform, if this render omitted its heading. */
function* profileLink(node: LinkNode, r: Render): ParentWriter {
  const href = renderDestination(node).href
  if (href !== undefined && r.resolution.goneTargets?.has(href) === true) {
    const frozen = Object.values(node.data ?? {}).map(frozenHeadingUse).find((use) => use !== undefined)
    if (frozen?.kind === 'xref') return escapeText(`</#${frozen.key}>`)
    if (frozen?.kind === 'reference') {
      const source = { ...node, ...(frozen.form === undefined ? {} : { refForm: frozen.form }) }
      return `[${yield node.children}]${unresolvedLabel(source, frozen.key)}`
    }
  }
  return yield* linkHtml(node, r)
}

export function* linkHtml(node: LinkNode, r: Render): ParentWriter {
  const key = node.key
  const { href, tooltip } = node.key === undefined ? node : renderDestination(node)
  const definition = definitionFor(r, node, key)
  // C2-H-081, C2-H-085: an unresolved reference writes its ordinary text, inside link text too.
  if (key !== undefined && isUnresolvedLink(r, href, definition)) {
    const html = singleText(r, node.children) ?? (yield node.children)
    return `[${html}]${unresolvedLabel(node, key)}`
  }
  // C2-H-081: a link inside link text writes its content and no element.
  if (r.linkDepth > 0) return yield node.children
  if (isDroppedLink(r, href ?? '', node)) return degradedInlines(r, node.children)
  const title = tooltip ?? definition?.tooltip
  const structural: Pair[] = [['href', destination(r, href ?? '', node)]]
  if (title !== undefined) structural.push(['title', title])
  const merged = withRel(r, withDefinition(node, definition), structural)
  pushAll(structural, referenceCarriers(r, node, key, definition))
  r.linkDepth++
  const outer = r.linkSnippet
  r.linkSnippet = SNIPPET_MARKS.get(node)
  const html = singleText(r, node.children) ?? (yield node.children)
  r.linkSnippet = outer
  r.linkDepth--
  const notes = r.linkNotes.length === 0 ? '' : r.linkNotes.join('')
  if (notes !== '') r.linkNotes.length = 0
  return `<a${attributes(r, merged, { structural, origin: node, element: 'a' })}>${html}</a>${notes}`
}

function image(node: ImageNode, r: Render): string {
  if (node.longDescription !== undefined) r.longDescriptions.push(node.longDescription)
  const key = node.key
  const target = key === undefined ? undefined : renderDestination(node)
  const src = target === undefined ? node.src : target.href
  const alt = node.alt ?? ''
  if (key !== undefined && src === undefined) return `![${escapeText(alt)}]${unresolvedLabel(node, key)}`
  const definition = definitionFor(r, node, key)
  const title = (target === undefined ? node.tooltip : target.tooltip) ?? definition?.tooltip
  const structural: Pair[] = [['src', destination(r, src ?? '', node)]]
  // C2-H-080: an unknown alt text, neither alt nor decorative, writes no alt attribute.
  if (node.alt !== undefined || node.decorative === true) structural.push(['alt', alt])
  if (title !== undefined) structural.push(['title', title])
  pushAll(structural, referenceCarriers(r, node, key, definition))
  return `<img${attributes(r, withDefinition(node, definition), { structural, origin: node, element: 'img' })}>`
}

function autolink(node: AutolinkNode, r: Render): string {
  const text = escapeText(node.text ?? node.href)
  if (r.linkDepth > 0 || isDroppedLink(r, node.href, node)) {
    // C2-H-215: as for a link, carriers with no `<a>` to stand on go on a span.
    return r.settings.roundtrip && SNIPPET_CARRIERS.has(node) ? `<span${snippetCarriers(node)}>${text}</span>` : text
  }
  const structural: Pair[] = [['href', destination(r, node.href, node)]]
  const written = withRel(r, node, structural)
  if (r.settings.roundtrip) structural.push(['data-carve-autolink', null])
  return `<a${attributes(r, written, { structural, origin: node, element: 'a' })}>${text}</a>`
}

function xref(node: XrefNode, r: Render): string {
  if (unresolvedFallback(node)) return escapeText(`</#${node.key}>`)
  const href = node.href
  // C2-H-177: outside the profile, inside a link written as text, it writes its link text, which the profile pass charged.
  const fits = r.derived.decided?.get(node)
  if (fits !== undefined) return escapeText(fits ? xrefDisplayText(r.resolution, node, r.settings.xrefDisplay) : node.key)
  // C2-H-086: unresolved, the characters as typed.
  if (href === undefined || r.resolution.goneTargets?.has(href) === true) return escapeText(`</#${node.key}>`)
  // C2-H-096: the generated text is plain text.
  const raw = xrefDisplayText(r.resolution, node, r.settings.xrefDisplay)
  let escaped: string
  let bytes: number | undefined
  // Short generated figure labels are usually unique, so caching each one costs more than counting its bytes.
  if (raw.length < 24) {
    escaped = escapeText(raw)
  } else {
    let cached = r.xrefTextCache.get(raw)
    if (cached === undefined) {
      const text = escapeText(raw)
      cached = { escaped: text, bytes: utf8Length(text) }
      r.xrefTextCache.set(raw, cached)
    }
    escaped = cached.escaped
    bytes = cached.bytes
  }
  // C2-H-201: past the budget the key stands for the generated text.
  const later = deferredOutput(r)
  const text = later ? later.add(() => xrefLabel(r, node, escaped, bytes)) : xrefLabel(r, node, escaped, bytes)
  if (r.linkDepth > 0) return text
  const structural: Pair[] = [['href', href]]
  if (r.settings.roundtrip) structural.push(['data-carve-xref', null])
  return `<a${attributes(r, node, { structural, element: 'a' })}>${text}</a>`
}

function xrefLabel(r: Render, node: XrefNode, escaped: string, bytes: number | undefined): string {
  return drawDerivedText(r, node, escaped, bytes) ? escaped : escapeText(node.key)
}

function noteMark(r: Render, node: FootnoteRefNode | InlineFootnoteNode, origin: FootnoteRefNode | InlineFootnoteNode,
  number: number, structural: Pair[]): string {
  const attrs = attributes(r, node, { structural, id: r.resolution.refIds.get(origin)!, idFirst: true, element: 'a' })
  return `<a${attrs}><sup>${number}</sup></a>`
}

/** A renderer can place a reference several times, or return an edited note. */
function rememberReference(r: Render, node: FootnoteRefNode | InlineFootnoteNode, origin: FootnoteRefNode | InlineFootnoteNode,
  original: InlineFootnoteNode | null): void {
  r.noteRefs.write(origin)
  if (node.type === 'inline_footnote' && original && original !== node) (r.noteBodies ??= []).push(node)
}

/** C2-H-088: the anchor of a footnote reference or of an inline footnote. */
function noteReference(node: FootnoteRefNode | InlineFootnoteNode, r: Render): string {
  const key = node.type === 'footnote_ref' ? node.key : undefined
  const origin = rendererOrigin(node)
  const note = unresolvedFallback(node) ? undefined : r.resolution.noteOf.get(origin)
  // C2-I-088: unresolved, its attribute blocks follow as one block in the fixed order (C2-I-085).
  if (note === undefined) return escapeText(`[^${key ?? ''}]${attributeBlockText(node)}`)
  if (r.activeExtensions?.count) rememberReference(r, node, origin, note.inline)
  const structural: Pair[] = [['href', `#${note.id}`], ['role', 'doc-noteref']]
  if (r.settings.roundtrip && key !== undefined) structural.push(['data-carve-footnote-label', key])
  if (r.linkDepth === 0) return noteMark(r, node, origin, note.number, structural)
  const use = r.settings.roundtrip ? SNIPPET_MARKS.get(node) : undefined
  if (use !== undefined && use !== r.linkSnippet) structural.push(['data-carve-snippet-mark', String(use)])
  r.linkNotes.push(noteMark(r, node, origin, note.number, structural))
  return ''
}

function math(node: MathNode, r: Render): string {
  const display = node.display
  const tag = node.attrs === undefined && node.lang === undefined && node.dir === undefined &&
    (!r.snippets || !SNIPPET_CARRIERS.has(node))
    ? ` class="math ${display ? 'display' : 'inline'}" role="math"`
    : attributes(r, node, { base: ['math', display ? 'display' : 'inline'], generated: [['role', 'math']] })
  const value = escapeText(node.value)
  // C2-H-151: the number of a numbered equation, which only a supplied tree holds.
  const number = node.number
  const numbered = number === undefined || !display
    ? ''
    : ` <span class="equation-number">${escapeText(`${node.numberPrefix ?? ''} ${number}`)}</span>`
  return `<span${tag}>${display ? `\\[${value}\\]` : `\\(${value}\\)`}</span>${numbered}`
}

/** C2-H-051, C2-H-053, C2-H-054: raw HTML is escaped unless `rawHtml` is on, and any other format is dropped. */
function rawInline(node: RawInlineNode, r: Render): string {
  if (node.format !== 'html') {
    loss(r, node, 'raw-format-dropped', `Dropped inline raw format "${node.format}" while rendering HTML`)
    return ''
  }
  // C2-H-051: with `rawHtml` on the payload is verbatim, with no carrier also under `roundtrip`.
  if (r.settings.rawHtml) return node.value
  // C2-H-172: the text of a roundtrip carrier keeps its bidirectional controls.
  if (r.settings.roundtrip) return `<span data-carve-raw="html">${escapeCarrierText(node.value)}</span>`
  return escapeText(node.value)
}

/** C2-H-100: a mention or a tag is an inert span, or a link when `social` gives a URL for it. */
function social(node: MentionNode | TagNode, r: Render): string {
  const mention = node.type === 'mention'
  const name = mention ? node.target : node.name
  const label = mention ? node.label : undefined
  const text = escapeText(label ?? `${mention ? '@' : '#'}${name}`)
  // C2-H-167: a linked mention or tag is a link for the profile, an inert span where the profile has no links.
  const url = r.linkDepth > 0 || !r.linksAllowed ? null : socialUrl(r.settings.social, node.type, name)
  const parts: TagParts = { base: [node.type], classFirst: true }
  if (url === null) return `<span${attributes(r, node, parts)}><strong>${text}</strong></span>`
  const structural: Pair[] = [['href', destination(r, url, node)]]
  const written = withRel(r, node, structural)
  return `<a${attributes(r, written, { ...parts, structural, element: 'a' })}>${text}</a>`
}

/** C2-H-101: the value of the `symbols` table verbatim, or the source; a span when it carries attributes. */
function symbol(node: SymbolNode, r: Render): string {
  const name = node.name
  const symbols = r.settings.symbols
  const value = (Object.hasOwn(symbols, name) ? symbols[name] : undefined) ?? escapeText(`:${name}:`)
  const tag = attributes(r, node, {})
  return tag === '' ? value : `<span${tag}>${value}</span>`
}

/** C2-H-049: a literal-text span is its escaped content, or a span when it carries attributes. */
function literal(node: LiteralInlineNode, r: Render): string {
  const tag = attributes(r, node, {})
  const value = escapeText(node.value)
  return tag === '' ? value : `<span${tag}>${value}</span>`
}

/** C2-H-098, C2-H-099. */
function abbreviation(node: AbbreviationNode, r: Render): string {
  const term = escapeText(node.key)
  const expansion = node.expansion ?? r.resolution.expansionOf.get(node)
  if (r.abbrDepth > 0 || expansion === undefined) return term
  const later = deferredOutput(r)
  return later ? later.add(() => abbrLabel(r, node, expansion, term)) : abbrLabel(r, node, expansion, term)
}

function abbrLabel(r: Render, node: AbbreviationNode, expansion: string, term: string): string {
  if (!drawDerivedText(r, node, expansion)) return term
  if (!carriesAttributes(r, node)) return `<abbr title="${escapeAttribute(expansion)}">${term}</abbr>`
  return `<abbr${attributes(r, node, { structural: [['title', expansion]] })}>${term}</abbr>`
}

/** C2-H-066, C2-H-067: the number of the caption, or the mark itself where the caption takes none. */
function captionNumber(node: CaptionNumberNode, r: Render): string {
  const n = node.n
  if (n === undefined) return '#'
  return r.settings.roundtrip ? `<span data-carve-caption-number>${n}</span>` : String(n)
}

/** C2-H-142. */
function* ruby(node: RubyNode, r: Render): ParentWriter {
  let html = ''
  for (const pair of node.pairs) {
    html += `${yield pair.base}<rp>(</rp><rt>${yield pair.annotation}</rt><rp>)</rp>`
  }
  return `<ruby${attributes(r, node, {})}>${html}</ruby>`
}

/**
 * C2-H-076: an inline extension written in source has no renderer and is a span. C2-A-123,
 * C2-X-004: a name with a dot names a registered extension, which this engine does not know, so
 * it renders through its fallback and is reported.
 */
function* inlineExtension(node: InlineExtensionNode, r: Render): ParentWriter {
  const name = node.name
  if (!name.includes('.')) return `<span${attributes(r, node, { base: [`ext-${name}`] })}>${yield node.children}</span>`
  const rendered = yield* r.renderInlineExtension(node)
  if (rendered !== null) return rendered
  if (r.failedExtension !== node) {
    loss(r, node, 'extension-fallback-rendered', `Rendered the fallback of the extension "${name}", which has no matching renderer`)
  }
  const restoreRefs = r.failedExtension === node ? unresolveFallback(node) : undefined
  let fallback: string
  try { fallback = yield node.fallback ?? node.children } finally { restoreRefs?.() }
  // C2-X-035: the attributes of the node go on a span around its fallback.
  const tag = attributes(r, node, {})
  return tag === '' ? fallback : `<span${tag}>${fallback}</span>`
}

const SOFT_BREAKS = { newline: '\n', space: ' ', br: '<br>\n' } as const

const WRITERS: InlineWriters = {
  comment: null,
  snippet_use: null,
  text: (node, r) => escapeTextNode(r, node.value),
  span,
  link,
  image,
  autolink,
  xref,
  footnote_ref: noteReference,
  inline_footnote: noteReference,
  code: (node, r) => `<code${carriesAttributes(r, node) ? attributes(r, node, {}) : ''}>${escapeTextNode(r, node.value)}</code>`,
  literal_inline: literal,
  math,
  raw_inline: rawInline,
  critic_comment: (node, r) =>
    `<span${attributes(r, withRevisionKeys(node, COMMENT_REVISION_KEYS), { base: ['critic-comment'] })}>${escapeText(node.value)}</span>`,
  mention: social,
  tag: social,
  symbol,
  non_breaking_space: () => '&nbsp;',
  // C2-H-045.
  hard_break: () => '<br>\n',
  // C2-H-203.
  soft_break: (_node, r) => SOFT_BREAKS[r.settings.softBreak],
  // C2-H-078.
  smart_punctuation: (node, r) => escapeText(r.settings.smartTypography ? quotedGlyph(node, r.settings.quotes) : node.source),
  abbreviation,
  caption_number: captionNumber,
  inline_extension: inlineExtension,
  small_caps: element('span', { base: ['smallcaps'] }),
  ruby,
  // C2-A-119: with no extension for citations the bracket text is written as text.
  citation_group: (node) => escapeText(node.raw),
  emphasis: element('em'),
  strong: element('strong'),
  underline: element('u'),
  strike: element('s'),
  highlight: element('mark'),
  superscript: element('sup'),
  subscript: element('sub'),
  insert: revisionElement('ins'),
  delete: revisionElement('del'),
} satisfies RequiredInlineWriters
