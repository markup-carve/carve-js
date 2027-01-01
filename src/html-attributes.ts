// Escaping, the attribute order of C2-H-009 and the filter of C2-H-128.
import type { RenderedExtensions } from './rendered-extensions.ts'
import { generatedValue } from './html-diff-values.ts'
import { rendererOrigin } from './resolve-extension.ts'
import { destinationRange, destinationSearchStart } from './destination-range.ts'
import { definitionRange, deniedAttributeRange, droppedAttributeRange, positionedSource } from './html-denied-attribute.ts'
import { SNIPPET_CARRIERS } from './snippet-marks.ts'
import {
  type Block, type BlockExtensionNode, type DocumentNode, type FootnoteNode, type Inline,
  type InlineExtensionNode, type InlineFootnoteNode,
  type IncludeNode, type ListItemNode, type Node, type ParagraphNode,
} from './ast.ts'
import type { BodyReplay, DeferredOutput, DirectiveBody, NotePlacement } from './html-placement.ts'
import { type DerivedBudget } from './derived-text.ts'
import { addFinding, type Diagnostic, type Findings, markTopLevelRange, standIn } from './diagnostics.ts'
import { DEFAULT_DENIED_SCHEMES } from './option-tables.ts'
import { ByteCursor, utf8Length } from './positions.ts'
import { type Settings, type UrlPolicy } from './options.ts'
import { CARRIERS, isDroppedAttribute } from './carrier-names.ts'
import { PROBE_REMOVED, STYLE_PATTERNS, URL_LIST_ATTRIBUTES } from './render-tables.ts'
import type { ReferenceLog } from './note-references.ts'
import { type Resolution } from './resolve.ts'
import { BIDI_FIRST, isAsciiLetter, isBidiControl } from './unicode.ts'

/**
 * An extension's content is a fresh inline list with its own comment boundaries. `inner`: a renderer placed it, so its
 * text never leads a line of a line block (C2-H-043), as the content of an element or a fallback does not.
 */
export interface ExtensionContent { content: readonly Inline[], inner?: true }
export type ExtensionWriter = Generator<ExtensionContent, string | null, string>
export interface ExtensionBlocks { blocks: readonly Node[], depth: number, relative: boolean }
/** `writer`: a writer that runs on a call stack of its own, for blocks nested deeper than one stack holds. */
export type ContentRequest = ExtensionContent | ExtensionBlocks | { writer: BlockWriter }
export type ContentWriter<T> = Generator<ContentRequest, T, string>
export type BlockWriter = ContentWriter<void>

/** The state of one render. */
export interface Render {
  taskLabels: ReadonlyMap<ListItemNode, string> | undefined
  extensionIds: number
  groupIds?: ReadonlyMap<string, number>
  /** The ids in use, each hyphen-led prefix of them, and the order of additions, so a failed renderer can undo its own. */
  usedIds: { ids: Set<string>, prefixes: Set<string>, generated: Set<string>, log: [Set<string>, string][] }
  renderInlineExtension: (node: InlineExtensionNode) => ExtensionWriter
  /** C2-X-092: the nodes whose renderer calls run now, outermost first, and those that reached the limit among them. */
  activeExtensions?: { nodes: Node[], exhausted: Set<Node> }
  failedExtension: BlockExtensionNode | InlineExtensionNode | null
  /** The block extension whose renderer returned core content, which holds its own indentation. */
  coreExtension: Node | null
  /** C2-X-036: what the renderers wrote, which decides the losses of a profile that count. */
  extensions: RenderedExtensions
  /** Writes blocks through the writer of their type: the dispatcher of html-blocks.ts, which the block families call back. */
  blockWriter: (r: Render, nodes: readonly Node[], level: number) => BlockWriter
  settings: Settings
  resolution: Resolution
  /** The output: every line with a line break before it, so the first character is cut off at the end. */
  out: string
  /** The lines written so far. */
  count: number
  losses: Findings
  /** C2-H-163: the `rel` value the profile writes on every link, or the empty string. */
  linkRel: string
  /** C2-H-167: whether the profile admits a link, which a linked mention or tag is. */
  linksAllowed: boolean
  /** Open links around the node that is written (C2-H-081), and open `abbr` spans (C2-H-099). */
  linkDepth: number
  /** C2-H-215: the innermost snippet use whose copy holds the open link. */
  linkSnippet?: number | undefined
  /** C2-H-088: note marks awaiting the close of the enclosing link. */
  linkNotes: string[]
  notePlacement?: NotePlacement
  directiveBody?: DirectiveBody
  bodyReplay?: BodyReplay
  noteSection?: { html: string, body: string, level: number }
  noteRefs: ReferenceLog
  noteOutput?: DeferredOutput
  /** Returned note bodies in output order, rolled back if a renderer fails. */
  noteBodies?: (InlineFootnoteNode | FootnoteNode)[]
  abbrDepth: number
  /** The paragraph that takes the backlinks of the note that is written, and their text (C2-H-091). */
  backlinkHost: ParagraphNode | IncludeNode | null
  backlinks: string
  /** C2-H-172: false where the text nodes are known to hold no bidirectional control. */
  bidi: boolean
  /** C2-H-052: whether the output holds escaped raw HTML. */
  rawEscaped: boolean
  /** C2-H-080: descriptions awaiting the end of the containing block. */
  longDescriptions: Block[][]
  /** C2-H-201: the tree, its budget for derived text (-1 until a node draws), what remains, and whether one did not fit. */
  document: DocumentNode
  source: string | number | undefined
  /** The text of each included file by its id. */
  files: ReadonlyMap<string, string> | undefined
  /** Maps the byte offsets of the loss ranges in `source`, and in each included file by its id. */
  byteCursors: Map<string | undefined, ByteCursor>
  /** C2-H-215: whether the snippet pass expanded the document, so an element may carry snippet carriers. */
  snippets: boolean
  /** C2-H-201: the derived-text budget of the render, shared with the profile pass. */
  derived: DerivedBudget
  xrefTextCache: Map<string, { escaped: string, bytes: number }>
  /** C2-H-019: the paragraphs a profile left writing nothing, whose refused destinations are reported once. */
  silenced: Set<Node>
  /** C2-H-043: whether a line of a line block is written, whose text keeps its whitespace columns. */
  verse: boolean
}

/** An attribute name and its value. A null value writes the bare name (C2-H-117). */
export type Pair = readonly [string, string | null]

/** What an element adds to the attributes its node carries. */
export interface TagParts {
  /** Element name for the named-property `name` mapping. */
  element?: string
  /** C2-H-010: written first, in the order given. A structural name replaces an authored key. */
  structural?: Pair[]
  /** Written with the structural ones, but the values are authored, so they pass the filter of C2-H-161 (C2-H-075). */
  derived?: (readonly [string, string])[]
  /** The id to write in place of the authored one, or null for none. */
  id?: string | null
  /** C2-H-012: classes before and behind the ones the author wrote. */
  base?: readonly string[]
  last?: readonly string[]
  /** Written behind the authored keys. An authored key of the same name replaces one. */
  generated?: Pair[]
  /** C2-H-015: an `align` key is written as a `text-align` declaration. */
  alignStyle?: boolean
  /** Declarations that follow the authored `style` (C2-H-057). */
  style?: string
  /** C2-H-032: the item declaration precedes an authored style. */
  styleFirst?: boolean
  /** C2-H-011: the id stands before the structural attributes, or the class does. */
  idFirst?: boolean
  classFirst?: boolean
  /** The node writes no authored attributes on this element. */
  bare?: boolean
  /** A block element, which carries its source line under `sourceLines` (C2-H-016). */
  block?: boolean
  /** The node of the tree a loss is reported on, where the node given is a copy of it. */
  origin?: Node
  /** Authored keys that are never written, whatever their letter case (C2-H-058). */
  withheld?: readonly string[]
}

const DENIED_BY_DEFAULT: ReadonlySet<string> = new Set(DEFAULT_DENIED_SCHEMES)
const ALIGN_VALUES = ['left', 'right', 'center']
const SPACE_CODE = 32
const GREATER_CODE = 62
const NO_BREAK_SPACE_CODE = 0xa0
const DELETE_CODE = 0x7f
const COLON_CODE = 58
const COMMA_CODE = 44
const BACKSLASH_CODE = 92
const MAX_ESCAPE_DIGITS = 6
const MAX_CODE_POINT = 0x10ffff
const REPLACEMENT = '\ufffd'

// Most inline leaves need no conversion. C2-H-176 also permits tab, LF, FF and CR in HTML.
// One character is cheaper to look at than to search.
const CHECK_TEXT = /[^\t\n\f\r\x20-\x7e]|[&<>]/
const CHECK_ATTRIBUTE = /[^\t\n\f\r\x20-\x7e]|[&<>"']/

/** C2-H-176: the width of a source character that HTML cannot carry literally. */
function invalidSurrogateWidth(text: string, at: number, code: number): number {
  if (code >= 0xdc00) {
    const before = text.charCodeAt(at - 1)
    return before >= 0xd800 && before <= 0xdbff ? 0 : 1
  }
  const next = text.charCodeAt(at + 1)
  if (!(next >= 0xdc00 && next <= 0xdfff)) return 1
  return (code & 0x3f) === 0x3f && (next === 0xdffe || next === 0xdfff) ? 2 : 0
}

function invalidHtmlWidth(text: string, at: number): number {
  const code = text.charCodeAt(at)
  if (code < 32) return code === 9 || code === 10 || code === 12 || code === 13 ? 0 : 1
  if (code >= 127 && code <= 159) return 1
  if (code >= 0xfdd0 && code <= 0xfdef) return 1
  if (code >= 0xfffe && code <= 0xffff) return 1
  return code >= 0xd800 && code <= 0xdfff ? invalidSurrogateWidth(text, at, code) : 0
}

/**
 * C2-H-002: the three markup characters and the no-break space. The text keeps its bidirectional
 * controls, so this is for text known to hold none and for the text of a roundtrip template (C2-H-172).
 */
export function escapeCarrierText(text: string): string {
  if (typeof text !== 'string') throw new TypeError('expected a string to escape')
  if (text.length > 1 && !CHECK_TEXT.test(text)) return text
  let out = ''
  let from = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code > GREATER_CODE && code < 127) continue
    const invalid = code < 32 || code >= 127 ? invalidHtmlWidth(text, at) : 0
    if (invalid > 0) {
      out += text.slice(from, at) + '\ufffd'
      at += invalid - 1
      from = at + 1
      continue
    }
    const entity = textEntity(code)
    if (entity === '') continue
    out += text.slice(from, at) + entity
    from = at + 1
  }
  return from === 0 ? text : out + text.slice(from)
}

/**
 * C2-H-002 and C2-H-172: a text node or a code span, escaped and, unless the render knows that the
 * inline content holds none, without its bidirectional controls.
 */
export function escapeTextNode(r: Render, text: string): string {
  return r.bidi ? escapeText(text) : escapeCarrierText(text)
}

/**
 * C2-H-002 and C2-H-172: text written between tags, escaped and without its bidirectional controls,
 * which are never written there. A short text is read once for both.
 */
export function escapeText(text: string): string {
  if (typeof text !== 'string') throw new TypeError('expected a string to escape')
  if (text.length > 1 && !CHECK_TEXT.test(text)) return text
  let out = ''
  let from = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code > GREATER_CODE && code < 127) continue
    const invalid = code < 32 || code >= 127 ? invalidHtmlWidth(text, at) : 0
    if (invalid > 0) {
      out += text.slice(from, at) + '\ufffd'
      at += invalid - 1
      from = at + 1
      continue
    }
    const entity = textEntity(code)
    if (entity === '' && (code < BIDI_FIRST || !isBidiControl(code))) continue
    out += text.slice(from, at) + entity
    from = at + 1
  }
  return from === 0 ? text : out + text.slice(from)
}

function textEntity(code: number): string {
  if (code > GREATER_CODE) return code === NO_BREAK_SPACE_CODE ? '&nbsp;' : ''
  if (code === 38) return '&amp;'
  if (code === 60) return '&lt;'
  if (code === 62) return '&gt;'
  return ''
}

function attributeEntity(code: number): string {
  if (code === 34) return '&quot;'
  if (code === 39) return '&apos;'
  return code === 0xa0 ? '' : textEntity(code)
}

/** C2-H-003: the five characters of an attribute value. A no-break space stays the character. */
export function escapeAttribute(text: string): string {
  if (typeof text !== 'string') throw new TypeError('expected a string to escape')
  if (!CHECK_ATTRIBUTE.test(text)) return text
  let out = ''
  let from = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code > GREATER_CODE && code < 127) continue
    const invalid = code < 32 || code >= 127 ? invalidHtmlWidth(text, at) : 0
    if (invalid > 0) {
      out += text.slice(from, at) + '\ufffd'
      at += invalid - 1
      from = at + 1
      continue
    }
    const entity = attributeEntity(code)
    if (entity === '') continue
    out += text.slice(from, at) + entity
    from = at + 1
  }
  return from === 0 ? text : out + text.slice(from)
}

function cursorIn(r: Render, source: string, file: string | undefined): ByteCursor {
  let cursor = r.byteCursors.get(file)
  if (cursor === undefined) r.byteCursors.set(file, cursor = new ByteCursor(source))
  return cursor
}

/** Gives `entry` a range that was found in the text of `file`, or in the top-level source. */
function setRange(entry: Diagnostic, range: Range, file: string | undefined): void {
  entry.range = range
  if (file === undefined) markTopLevelRange(entry)
}

/** C2-W-138 uses the original bytes of the part named by the finding. */
function sourceRange(r: Render, entry: Diagnostic, node: Node, needle: string, length: number): void {
  const source = positionedSource(r, node)
  if (source === undefined || node.pos === undefined) return
  const { startOffset: from, endOffset: to, file } = node.pos
  // In an included file only a denied destination is located below its node.
  if (file !== undefined && entry.code !== 'destination-denied') return
  const cursor = cursorIn(r, source, file)
  if (entry.code === 'destination-denied' && (node.type === 'link' || node.type === 'image') && node.refForm === undefined) {
    const base = destinationSearchStart(node, from, to)
    const raw = source.slice(cursor.stringOffset(base), cursor.stringOffset(to))
    const range = destinationRange(raw, needle, base, node)
    if (range !== undefined) setRange(entry, range, file)
    return
  }
  const start = source.indexOf(needle, cursor.stringOffset(from))
  if (start < 0) return
  const startOffset = cursor.byteOffset(start)
  if (file !== undefined && startOffset >= to) return
  setRange(entry, { startOffset, endOffset: startOffset + utf8Length(source.slice(start, start + length)) }, file)
}

type Range = NonNullable<Findings['entries'][number]['range']>

// Every copy of a snippet node gives the same range, and the cursor would walk back to the definition for each one.
const COPY_RANGES = new WeakMap<Node, Map<string, Range | undefined>>()

/** `sourceRange` from the start of `node`, or of the authored node a snippet copy stands for. */
function nodeRange(r: Render, entry: Findings['entries'][number], node: Node, needle: string, length: number): void {
  const authored = standIn(node)
  if (authored.pos === undefined) return
  if (authored === node) return sourceRange(r, entry, authored, needle, length)
  let ranges = COPY_RANGES.get(authored)
  if (ranges === undefined) COPY_RANGES.set(authored, ranges = new Map<string, Range | undefined>())
  const key = `${entry.code}:${length}:${needle}`
  if (!ranges.has(key)) {
    sourceRange(r, entry, authored, needle, length)
    ranges.set(key, entry.range)
  }
  const range = ranges.get(key)
  if (range === undefined) return
  setRange(entry, { ...range }, authored.pos.file)
}

/** C2-H-132: a render loss on `node`, or on the document when it is null. */
export function loss(r: Render, node: Node | null, code: Diagnostic['code'], message: string,
  severity: 'error' | 'warning' = 'warning'): void {
  addFinding(r.losses, node, { code, severity, channel: 'render-loss', message })
}

function isSchemeCharacter(code: number): boolean {
  return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 43 || code === 45 || code === 46
}

/** C2-H-159: a character that is removed from a destination before its scheme is read. */
function isProbeRemoved(code: number): boolean {
  if (code > SPACE_CODE && code < DELETE_CODE) return false
  for (const [from, to] of PROBE_REMOVED) if (code >= from && code <= to) return true
  return false
}

/** C2-H-159: the scheme of `url` in lower case, or the empty string when it has none. */
export function urlScheme(url: string): string {
  let removed = false
  for (let at = 0, length = 0; at < url.length; at++) {
    const code = url.charCodeAt(at)
    if (isProbeRemoved(code)) removed = true
    else if (code === COLON_CODE) return length === 0 ? '' : schemeText(url, at, removed)
    else if (length++ === 0 ? !isAsciiLetter(code) : !isSchemeCharacter(code)) return ''
  }
  return ''
}

/** C2-H-159, C2-H-173: whether a URL sink passes the same scheme test as the HTML renderer. */
export function isUrlAllowed(url: string, policy: UrlPolicy = {}): boolean {
  const scheme = urlScheme(url)
  if (scheme === '') return true
  if (policy.allow !== undefined) return policy.allow.some((allowed) => allowed.toLowerCase() === scheme)
  const denied = policy.deny ?? DEFAULT_DENIED_SCHEMES
  return !denied.some((item) => item.toLowerCase() === scheme)
}

/** The scheme that ends before `colon`, in lower case and without the characters that C2-H-159 removes. */
function schemeText(url: string, colon: number, removed: boolean): string {
  if (!removed) return url.slice(0, colon).toLowerCase()
  let scheme = ''
  for (let at = 0; at < colon; at++) if (!isProbeRemoved(url.charCodeAt(at))) scheme += url[at]!
  return scheme.toLowerCase()
}

/** C2-H-160: whether the scheme of `url` passes the URL policy. A URL with no scheme passes. */
function schemePasses(r: Render, url: string): boolean {
  return passesPolicy(r.settings, url)
}

/** C2-H-160: whether the scheme of `url` passes the URL policy of `settings`. */
export function passesPolicy(settings: Pick<Settings, 'allowed' | 'denied'>, url: string): boolean {
  const scheme = urlScheme(url)
  if (scheme === '') return true
  return settings.allowed !== null ? settings.allowed.has(scheme) : !settings.denied!.has(scheme)
}

/** C2-H-160: a destination the policy denies is written as the empty string, and the denial is reported on `node`. */
export function destination(r: Render, url: string, node: Node): string {
  return isDenied(r, url, node) ? '' : url
}

/** C2-H-160: whether the policy denies `url`, with nothing reported. */
export function deniesUrl(r: Render, url: string): boolean {
  return !schemePasses(r, url)
}

/** C2-H-160: whether the policy denies `url`, which is then reported on `node`. */
export function isDenied(r: Render, url: string, node: Node): boolean {
  if (schemePasses(r, url)) return false
  loss(r, node, 'destination-denied', node.type === 'image'
    ? 'Blanked a denied image source' : 'Blanked a denied destination scheme', 'error')
  const entry = r.losses.entries.at(-1)!
  const href = node.type === 'link' || (node.type === 'autolink' && r.source === undefined)
  const field = href ? 'href' : node.type === 'image' ? 'src' : undefined
  if (field !== undefined) {
    r.losses.steps ??= new Map()
    r.losses.steps.set(entry, `/${field}`)
  }
  const definition = (node.type === 'link' || node.type === 'image') && node.key !== undefined
    ? r.resolution.definitionOf.get(rendererOrigin(node)) ?? r.resolution.definitions.get(node.key) : undefined
  if (definition === undefined) nodeRange(r, entry, node, url, url.length)
  else definitionRange(r, node, definition)
  return true
}

/** C2-H-161: true when the text of `value[start, end)` before its first colon is a scheme of the default deny list. */
function hasDeniedPrefix(value: string, start: number, end: number): boolean {
  let prefix = ''
  for (let at = start; at < end; at++) {
    const code = value.charCodeAt(at)
    if (code === COLON_CODE) return DENIED_BY_DEFAULT.has(prefix)
    if (!isProbeRemoved(code)) prefix += value[at]!.toLowerCase()
  }
  return false
}

function isAsciiWhitespace(code: number): boolean {
  return code === SPACE_CODE || (code >= 9 && code <= 13 && code !== 11)
}

/** C2-H-161: true when `fails` holds for one entry of a list of URLs. `commas` also separate entries. */
function listHas(value: string, commas: boolean, fails: (start: number, end: number) => boolean): boolean {
  let start = 0
  for (let at = 0; at <= value.length; at++) {
    const code = at < value.length ? value.charCodeAt(at) : SPACE_CODE
    if (!isAsciiWhitespace(code) && !(commas && code === COMMA_CODE)) continue
    if (at > start && fails(start, at)) return true
    start = at + 1
  }
  return false
}

function listHasDeniedPrefix(value: string, commas: boolean): boolean {
  return listHas(value, commas, (start, end) => hasDeniedPrefix(value, start, end))
}

/**
 * C2-H-159, C2-H-161: the value of a URL list attribute, empty when one of its tokens fails the URL policy. A token that
 * fails is a destination the policy denies, reported as one (C2-H-160).
 */
export function urlListValue(r: Render, name: string, value: string, origin: Node | null): string {
  const commas = URL_LIST_ATTRIBUTES.get(name)
  if (commas === undefined || value === '') return value
  let tokenStart = 0
  let tokenEnd = 0
  if (!listHas(value, commas, (start, end) => {
    tokenStart = start
    tokenEnd = end
    return !schemePasses(r, value.slice(start, end))
  })) return value
  loss(r, origin, 'destination-denied', 'Blanked a denied destination scheme', 'error')
  if (origin !== null) deniedAttributeRange(r, standIn(origin), name, value, tokenStart, tokenEnd)
  return ''
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48
  const lower = code | 32
  return lower >= 97 && lower <= 102 ? lower - 87 : -1
}

/** C2-H-162: the character a CSS escape at `at`, behind the backslash, stands for, and the offset behind the escape. */
function cssEscape(value: string, at: number): [string, number] {
  let code = 0
  let p = at
  while (p < value.length && p - at < MAX_ESCAPE_DIGITS && hexValue(value.charCodeAt(p)) >= 0) {
    code = code * 16 + hexValue(value.charCodeAt(p))
    p++
  }
  if (p === at) {
    // A backslash before a line break stands for nothing, and before any other character for that character.
    const next = value[at] ?? ''
    return [next === '\n' ? '' : next, at + 1]
  }
  // One whitespace character behind the digits belongs to the escape.
  if (p < value.length && isAsciiWhitespace(value.charCodeAt(p))) p++
  return [code === 0 || code > MAX_CODE_POINT ? REPLACEMENT : String.fromCodePoint(code), p]
}

/** C2-H-162: `value` with its CSS escapes decoded, its whitespace removed and its ASCII letters in lower case. */
function cssProbe(value: string): string {
  let decoded = ''
  for (let at = 0; at < value.length;) {
    if (value.charCodeAt(at) !== BACKSLASH_CODE) {
      decoded += value[at++]!
      continue
    }
    const [char, next] = cssEscape(value, at + 1)
    decoded += char
    at = next
  }
  let compact = ''
  for (const char of decoded) if (char.trim() !== '') compact += char.toLowerCase()
  return compact
}

function hasDangerousCss(value: string): boolean {
  const probe = cssProbe(value)
  return STYLE_PATTERNS.some((pattern) => probe.includes(pattern))
}

/**
 * C2-H-161, C2-H-162: the value of an authored key as it is written, which is empty when it fails a test. Every
 * authored value reaches the output through here: the keys, the classes, the language, `rel` and the derived values.
 */
export function keyValue(name: string, value: string): string {
  // Only a value with a colon has a scheme to test, and only `style` has other tests.
  if (name !== 'style' && !value.includes(':')) return value
  const commas = URL_LIST_ATTRIBUTES.get(name)
  // The whole value is tested too: a scheme split by a separator, `java script:`, fails as it does in a single URL.
  if (hasDeniedPrefix(value, 0, value.length) || (commas !== undefined && listHasDeniedPrefix(value, commas))) return ''
  return name === 'style' && hasDangerousCss(value) ? '' : value
}

/** Whether the HTML writer blanks an authored value under the selected URL policy. */
export function isAuthoredAttributeValueFiltered(name: string, value: string, policy: UrlPolicy = {}): boolean {
  const folded = name.toLowerCase()
  if (keyValue(folded, value) !== value) return true
  const commas = URL_LIST_ATTRIBUTES.get(folded)
  return commas !== undefined && listHas(value, commas, (start, end) => !isUrlAllowed(value.slice(start, end), policy))
}

function withDeclaration(style: string, declaration: string): string {
  const authored = style.trim()
  if (authored === '') return declaration
  return `${authored}${authored.endsWith(';') ? '' : ';'} ${declaration}`
}

/** The attributes of one element as they are collected: no name twice, compared without regard to case (C2-H-013). */
class AttributeList {
  text = ''
  /** Set when the list collects unprefixed, unescaped pairs for an extension renderer (C2-X-033) instead of text. */
  private pairs: (readonly [string, string | true])[] | null = null
  private readonly used = new Set<string>()
  private readonly prefix: string
  private readonly element: string | undefined

  constructor(prefix: string, element?: string) {
    this.prefix = prefix
    this.element = element
  }

  /** Collects the pairs instead of the text from here on, into the list it returns. */
  collect(): (readonly [string, string | true])[] {
    this.pairs = []
    return this.pairs
  }

  has(name: string): boolean {
    return this.used.has(name.toLowerCase())
  }

  claim(name: string): void {
    this.used.add(name.toLowerCase())
  }

  add(name: string, value: string | null): void {
    if (this.has(name)) return
    this.claim(name)
    if (this.pairs !== null) this.pairs.push([name, value ?? true])
    else if (value === null) this.text += ` ${name}`
    else {
      const written = this.prefix === '' ? value : prefixAttribute(this.prefix, name, value, this.element)
      this.text += ` ${name}="${escapeAttribute(written)}"`
    }
  }
}

const ID_REFERENCES = new Set([
  'aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-details',
  'aria-errormessage', 'aria-flowto', 'for', 'headers', 'list', 'form', 'itemref',
])
const NAMED_ELEMENTS = new Set(['a', 'img', 'form', 'embed', 'iframe', 'object'])

/** C2-H-223: map one emitted attribute value after id allocation and before HTML escaping. */
export function prefixAttribute(prefix: string, name: string, value: string, element?: string): string {
  if (prefix === '') return value
  const key = name.toLowerCase()
  if (key === 'id' || (key === 'name' && element !== undefined && NAMED_ELEMENTS.has(element.toLowerCase()))) return prefix + value
  if (key === 'href') return value.startsWith('#') && value.length > 1 ? `#${prefix}${value.slice(1)}` : value
  if (ID_REFERENCES.has(key) && value !== '') return value.replace(/[^\t\n\f\r ]+/g, (token) => prefix + token)
  return value
}

function addClasses(list: AttributeList, node: Node | null, parts: TagParts): void {
  const authored = parts.bare === true ? [] : node?.attrs?.classes ?? []
  if (authored.length === 0 && parts.base === undefined && parts.last === undefined) return
  // A class that occurs twice is written once, at its first place, as in 0.1. An authored one that fails C2-H-161 is left out.
  const classes = new Set(parts.base)
  for (const name of authored) if (keyValue('class', name) !== '') classes.add(name)
  for (const name of parts.last ?? []) classes.add(name)
  if (classes.size > 0) list.add('class', [...classes].join(' '))
}

/** C2-H-015: an `align` value with ASCII whitespace trimmed and ASCII letters lowered. */
function foldedAlign(value: string): string {
  return value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

/** The declarations that follow the authored style: the alignment of C2-H-015 and those the element gives. */
function styleDeclarations(keyValues: [string, string][], parts: TagParts): string {
  let declarations = parts.style ?? ''
  if (parts.alignStyle !== true) return declarations
  for (const [key, value] of keyValues) {
    if (key.toLowerCase() === 'align' && ALIGN_VALUES.includes(foldedAlign(value))) declarations = `text-align: ${foldedAlign(value)};`
  }
  return declarations
}

/** What the keys of one node give the `style` attribute: the declarations they add, and whether one of them is `style`. */
interface StyleFacts {
  declarations: string
  hasStyle: boolean
}

/** The value of the `style` key: the declarations of the other keys follow what the author wrote. */
function styleValue(value: string, declarations: string, first: boolean): string {
  const written = keyValue('style', value)
  if (first && declarations !== '') return written === '' ? declarations : `${declarations}; ${written}`
  return declarations === '' ? written : withDeclaration(written, declarations)
}

function carrierDropped(r: Render, key: string, value: string, origin: Node | null): void {
  loss(r, origin, 'carrier-attribute-dropped',
    `Dropped the authored attribute ${key}: the name is reserved for roundtrip import`)
  if (origin === null || droppedAttributeRange(r, standIn(origin), key.toLowerCase(), value)) return
  nodeRange(r, r.losses.entries.at(-1)!, origin, key, key.length + (value === '' ? 0 : value.length + 1))
}

/** C2-H-116: reports the reserved names of a definition, whose attributes no element takes. */
export function loseReservedNames(r: Render, node: Node): void {
  for (const [key, value] of node.attrs?.keyValues ?? []) if (CARRIERS.has(key.toLowerCase())) carrierDropped(r, key, value, node)
}

function addKeyValue(
  r: Render, list: AttributeList, [key, value]: [string, string], parts: TagParts, style: StyleFacts, origin: Node | null,
): void {
  const name = key.toLowerCase()
  if (isDroppedAttribute(name)) return
  // C2-H-116: reported even when the element already wrote a carrier of that name.
  if (CARRIERS.has(name)) return carrierDropped(r, key, value, origin)
  if (list.has(name)) return
  if (name === 'style') return list.add(key, styleValue(value, style.declarations, parts.styleFirst === true))
  if (name !== 'align' || parts.alignStyle !== true || !ALIGN_VALUES.includes(foldedAlign(value))) {
    return list.add(key, urlListValue(r, name, keyValue(name, value), origin))
  }
  if (!style.hasStyle) list.add('style', style.declarations)
}

function addKeyValues(r: Render, list: AttributeList, keyValues: [string, string][], parts: TagParts, origin: Node | null): void {
  const hasStyle = keyValues.some(([key]) => key.toLowerCase() === 'style')
  const style: StyleFacts = { declarations: styleDeclarations(keyValues, parts), hasStyle }
  for (const pair of keyValues) addKeyValue(r, list, pair, parts, style, origin)
  if (style.declarations !== '') list.add('style', style.declarations)
}

/** The id an element writes: the one its parts name, or the authored one. */
function writtenId(node: Node | null, parts: TagParts): string | undefined {
  if (parts.id !== undefined) return parts.id ?? undefined
  return parts.bare === true ? undefined : node?.attrs?.id
}

/** C2-H-016: the source line of a block element, or null. */
function sourceLine(r: Render, node: Node | null, parts: TagParts): string | null {
  if (!r.settings.sourceLines || parts.block !== true || node?.pos === undefined) return null
  return String(node.pos.startLine)
}

/** C2-H-018: a node whose element carries attributes, a language or a direction (C2-A-031), dropped ones too (C2-H-017). */
export function carriesAttributes(r: Render, node: Node): boolean {
  return node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined || hasCarriers(r, node)
}

/** C2-H-215: whether `node` carries the carriers of an expanded snippet use. */
function hasCarriers(r: Render, node: Node | null): boolean {
  return r.snippets && node !== null && SNIPPET_CARRIERS.has(node)
}

/** The authored parts behind the id: the classes, the language and the keys. */
function addAuthored(r: Render, list: AttributeList, node: Node | null, parts: TagParts): void {
  const authored = parts.bare === true ? null : node
  addClasses(list, node, parts)
  if (authored?.lang !== undefined) list.add('lang', keyValue('lang', authored.lang))
  // C2-H-009, C2-H-013: the direction follows the language, and the field replaces an authored `dir` key.
  if (authored?.dir !== undefined) list.add('dir', authored.dir)
  const keyValues = authored?.attrs?.keyValues
  if (keyValues !== undefined || parts.style !== undefined) addKeyValues(r, list, keyValues ?? [], parts, parts.origin ?? node)
}

/** True when an element writes its structural attributes and nothing else, which holds for most links and images. */
function isStructuralOnly(r: Render, node: Node | null, parts: TagParts): boolean {
  if (hasCarriers(r, node)) return false
  if (node !== null && parts.bare !== true && carriesAttributes(r, node)) return false
  if (parts.id !== undefined && parts.id !== null) return false
  if (parts.base !== undefined || parts.last !== undefined || parts.generated !== undefined || parts.style !== undefined) return false
  if (parts.derived !== undefined && parts.derived.length > 0) return false
  return !(r.settings.sourceLines && parts.block === true)
}

/** The structural attributes as they stand. An element names none of them twice. */
function structuralText(pairs: Pair[], prefix: string, element?: string): string {
  let text = ''
  // No for-of and no destructuring: under an interpreter each allocates an iterator and its results.
  pairs.forEach((pair) => {
    const name = pair[0]
    const value = pair[1]
    if (value === null) text += ` ${name}`
    else text += ` ${name}="${escapeAttribute(prefix === '' ? value : prefixAttribute(prefix, name, value, element))}"`
  })
  return text
}

/** C2-H-075, C2-H-161: an attribute whose value the element takes from an authored key passes the filter of that key. */
function addDerived(list: AttributeList, parts: TagParts): void {
  for (const [name, value] of parts.derived ?? []) list.add(name, keyValue(name.toLowerCase(), value))
}

/** C2-H-009: the attributes of one element, each with a leading space. */
export function attributes(r: Render, node: Node | null, parts: TagParts): string {
  if (isStructuralOnly(r, node, parts)) return structuralText(parts.structural ?? [], r.settings.idPrefix, parts.element)
  const list = collectAttributes(r, node, parts, new AttributeList(r.settings.idPrefix, parts.element))
  // C2-H-016: the source line stands after the snippet carriers too.
  const text = list.text + renderCarriers(r, node, parts.origin)
  const line = sourceLine(r, node, parts)
  return line === null ? text : `${text} data-source-line="${generatedValue(r.settings, line)}"`
}

/** C2-X-033: the same attributes as `attributes`, as name and value pairs the host escapes and maps later. */
export function attributePairs(r: Render, node: Node | null, parts: TagParts): (readonly [string, string | true])[] {
  const list = new AttributeList('', parts.element)
  const pairs = list.collect()
  collectAttributes(r, node, parts, list)
  const carrier = r.snippets && node !== null ? SNIPPET_CARRIERS.get(parts.origin ?? node) : undefined
  if (carrier !== undefined) {
    pairs.push(['data-carve-snippet', `${carrier.n}:${carrier.mode}:$${carrier.name}`])
    if (carrier.include) pairs.push(['data-carve-snippet-scope', 'include'])
  }
  const line = sourceLine(r, node, parts)
  if (line !== null) pairs.push(['data-source-line', line])
  return pairs
}

function collectAttributes(r: Render, node: Node | null, parts: TagParts, list: AttributeList): AttributeList {
  const id = writtenId(node, parts)
  if (parts.idFirst === true && id !== undefined) list.add('id', id)
  if (parts.classFirst === true) addClasses(list, node, parts)
  for (const [name, value] of parts.structural ?? []) list.add(name, value)
  addDerived(list, parts)
  // The source line is structural, so it replaces an authored key, and it is written last.
  const line = sourceLine(r, node, parts)
  if (line !== null) list.claim('data-source-line')
  for (const name of parts.withheld ?? []) list.claim(name)
  if (id !== undefined) list.add('id', id)
  addAuthored(r, list, node, parts)
  for (const [name, value] of parts.generated ?? []) list.add(name, value)
  return list
}

// The carriers sit on the authored node; `node` may be a copy with keys taken out.
function renderCarriers(r: Render, node: Node | null, origin: Node | undefined): string {
  return r.snippets && node !== null ? snippetCarriers(r, origin ?? node) : ''
}

/** C2-H-215: the carriers of an expanded snippet use, or nothing. */
export function snippetCarriers(r: Render, node: Node | null): string {
  const carrier = node === null ? undefined : SNIPPET_CARRIERS.get(node)
  if (carrier === undefined) return ''
  const scope = carrier.include ? ' data-carve-snippet-scope="include"' : ''
  return ` data-carve-snippet="${generatedValue(r.settings, String(carrier.n))}:${carrier.mode}:$` + `${carrier.name}"${scope}`
}

/** C2-H-139: the attribute block of an unresolved reference as text, in the fixed order. */
export function attributeBlockText(node: Node): string {
  const attrs = node.attrs
  if (attrs === undefined && node.lang === undefined) return ''
  const parts: string[] = []
  if (attrs?.id !== undefined) parts.push(`#${attrs.id}`)
  for (const name of attrs?.classes ?? []) parts.push(`.${name}`)
  if (node.lang !== undefined) parts.push(`:${node.lang}`)
  for (const [key, value] of attrs?.keyValues ?? []) parts.push(keyText(key, value))
  return parts.length === 0 ? '' : `{${parts.join(' ')}}`
}

function keyText(key: string, value: string): string {
  if (value === '') return key
  // Whitespace is a space, a tab or a line break; a lone CR is content (C2-B-010).
  const plain = !/[ \t\n"'\\|}]/.test(value)
  return plain ? `${key}=${value}` : `${key}="${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}
