// The Markdown export: CommonMark with the GFM tables, task lists, strikethrough and footnotes. What Markdown cannot
// spell falls back to inline HTML (escaped where it is author content) or flattens, and the flattening is reported.

import {
  type Attrs, type AutolinkNode, isBreak, isInlineParent, type EmphasisNode, type ImageNode, type Inline, type LinkNode, type MentionNode,
  type Node, type NodeHandlers, type StrongNode, type TagNode
} from '../ast.ts'

import { socialUrl } from '../social.ts'
import { isAsciiPunctuation } from '../unicode.ts'

import { verseLeadTextIndex, verseSpacing } from '../verse.ts'

import { autolinkEscapes, pushReversed } from './markdown-autolinks.ts'

import {
  allowedDestination, commentDeniedAutolink, commentDeniedLink, commentLinkText, descend, dispatch, drawDerived, expansionKey,
  type Exporter, isSkippedBreak, isUnresolved, loss, noteLabel, rawDropped, referenceLabel, smartText, stripBidi, xrefText
} from './common.ts'

import { type NestedWriter, writeNested } from '../nested-writer.ts'

import { linkText } from './markdown-line.ts'
import { gfmLabel, withMarker, paragraphText, type MarkdownState } from './markdown.ts'

/** Drops what the target cannot carry: CR, DEL and the C1 range. The other C0 controls are content. */
export function clean(text: string): string {
  return text.replace(/[\r\u007f-\u009f]/gu, '')
}

export function escapeHtml(text: string): string {
  return clean(text).replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}

export function escapeRawHtml(text: string): string {
  return escapeText(escapeHtml(text)).replace(/\\&/gu, '&')
}

function escapeAttribute(text: string): string {
  return escapeHtml(text).replace(/"/gu, '&quot;')
}

/**
 * Backslash-escapes the characters that would read as Markdown inside a line. An underscore between two letters or
 * digits cannot open or close emphasis, so it stays as written; a `<` is escaped only where it could open HTML. An
 * escaped `]` already keeps a bracket from forming a link, so `[` is escaped only inside a link label, where an
 * unbalanced one would take the label's closing bracket.
 */
export function escapeText(text: string, label = false, across?: ReadonlySet<number>, autolinks?: ReadonlySet<number>): string {
  let out = ''
  const value = clean(text)
  const paired = across ?? (value.includes('_') ? pairedUnderscores(value) : new Set<number>())
  if (autolinks === undefined) {
    for (let at = 0; at < value.length; at++) out += escapedCharacter(value, at, label, paired)
    return out
  }
  for (let at = 0; at < value.length; at++) {
    out += autolinks.has(at) ? autolinkEscape(value[at]!) : escapedCharacter(value, at, label, paired)
  }
  return out
}

/** Both GFM readers link an address whatever escape its `@` takes, so an empty comment splits it (0.1 section 8i E1). */
function autolinkEscape(ch: string): string {
  return ch === '@' ? '<!---->@' : `\\${ch}`
}

/**
 * The inlines a span or an inline extension writes with no markup around them. An abbreviation counts too: the
 * derived-text budget can refuse its `<abbr>`, and an escape too many reads the same while one too few makes a link.
 */
function flattenedInlines(node: Inline): readonly Inline[] | undefined {
  if (node.type === 'span') return node.children
  if (node.type === 'inline_extension') return node.name.includes('.') && node.fallback !== undefined ? node.fallback : node.children
  return undefined
}

/** Literal underscores need an escape only where a later underscore can close a GFM emphasis run. */
function underscoreRoles(value: string, at: number): number {
  const before = codePointBefore(value, at)
  const after = codePointAt(value, at + 1)
  const beforeEdge = isEdge(before)
  const afterEdge = isEdge(after)
  const beforePunctuation = punctuationReaders(before)
  const afterPunctuation = punctuationReaders(after)
  let roles = 0
  // An underscore one reader pairs needs its escape (carve#7180); the roles of every reader are joined.
  for (let reader = 1; reader <= EVERY_READER; reader <<= 1) {
    const punctuationBefore = (beforePunctuation & reader) !== 0
    const punctuationAfter = (afterPunctuation & reader) !== 0
    const left = !afterEdge && (!punctuationAfter || beforeEdge || punctuationBefore)
    const right = !beforeEdge && (!punctuationBefore || afterEdge || punctuationAfter)
    roles |= (left && (!right || punctuationBefore) ? 1 : 0) | (right && (!left || punctuationAfter) ? 2 : 0)
  }
  return roles
}

function pairedUnderscores(value: string): Set<number> {
  const open: number[] = []
  const close: number[] = []
  for (let at = 0; at < value.length; at++) {
    if (value[at] !== '_') continue
    const roles = underscoreRoles(value, at)
    if ((roles & 1) !== 0) open.push(at)
    if ((roles & 2) !== 0) close.push(at)
  }
  const paired = new Set<number>()
  const firstOpen = open[0] ?? Infinity
  const lastClose = close.at(-1) ?? -Infinity
  for (const at of open) if (at < lastClose) paired.add(at)
  for (const at of close) if (at > firstOpen) paired.add(at)
  return paired
}

/**
 * The literal text an inline emits without a Markdown or HTML boundary. C2-H-163: a link or an autolink that the comment
 * profile denies is its label, which joins the text around it.
 */
export function inlineLiteral(x: Exporter, node: Inline): string | undefined {
  if (node.type === 'link') return commentDeniedLink(x, node) ? clean(commentLinkText(x, node)) : undefined
  if (node.type === 'autolink') return commentDeniedAutolink(x, node) ? clean(node.text ?? node.href) : undefined
  if (node.type === 'text' || node.type === 'literal_inline') return clean(node.value)
  if (node.type === 'mention') return clean(node.label ?? `@${node.target}`)
  if (node.type === 'tag') return clean(`#${node.name}`)
  if (node.type === 'citation_group') return clean(node.raw)
  if (node.type === 'symbol') return `:${clean(node.name)}:`
  return undefined
}

/** A view of literal text across flattened nodes, with each underscore mapped back to its node. */
function inlineUnderscorePairs(x: Exporter, list: readonly Inline[]): Map<Inline, ReadonlySet<number>> | undefined {
  const marks: { node: Inline, local: number, global: number }[] = []
  let view = ''
  const pending: (Inline | string)[] = []
  const nonliteral = (node: Inline): void => {
    if (node.type === 'soft_break' || node.type === 'hard_break') view += '\n'
    else if (node.type === 'raw_inline') view += node.format === 'html' ? escapeRawHtml(node.value).replace(/\\_/gu, '~') : ''
    else if (node.type === 'comment') return
    else if ('children' in node && Array.isArray(node.children)) {
      const flattened = flattenedInlines(node) !== undefined
      if (!flattened) {
        view += '~'
        pending.push('~')
      }
      pushReversed(pending, node.children as Inline[])
    }
    // A generated inline may end in punctuation. Treat its unknown edge as punctuation so literal marks cannot pair.
    else view += '~'
  }
  const literal = (node: Inline, value: string): void => {
    for (let at = value.indexOf('_'); at !== -1; at = value.indexOf('_', at + 1)) {
      marks.push({ node, local: at, global: view.length + at })
    }
    view += value
  }
  pushReversed(pending, list)
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node === 'string') {
      view += node
      continue
    }
    const value = inlineLiteral(x, node)
    if (value === undefined) nonliteral(node)
    else literal(node, value)
  }
  if (marks.length === 0 || view.indexOf('_') === view.lastIndexOf('_')) return undefined
  const paired = pairedUnderscores(view)
  if (paired.size === 0) return undefined
  const byNode = new Map<Inline, Set<number>>()
  for (const mark of marks) {
    if (!paired.has(mark.global)) continue
    const positions = byNode.get(mark.node) ?? new Set<number>()
    positions.add(mark.local)
    byNode.set(mark.node, positions)
  }
  return byNode
}

function mergedUnderscorePairs(
  parent: Map<Inline, ReadonlySet<number>> | undefined,
  local: Map<Inline, ReadonlySet<number>> | undefined,
): Map<Inline, ReadonlySet<number>> | undefined {
  if (local === undefined) return parent
  if (parent === undefined) return local
  const merged = new Map(parent)
  for (const [node, positions] of local) {
    const inherited = merged.get(node)
    merged.set(node, inherited === undefined ? positions : new Set([...inherited, ...positions]))
  }
  return merged
}

const REFERENCE_OPENER = /^&(?:#[0-9]{1,7};|#[xX][0-9a-fA-F]{1,6};|[A-Za-z][A-Za-z0-9]*;)/u

function escapedCharacter(value: string, at: number, label: boolean, paired: ReadonlySet<number>): string {
  const ch = value[at]!
  if (ch === '_') return paired.has(at) ? '\\_' : ch
  if ('\\`*~]'.includes(ch) || (ch === '[' && label)) return `\\${ch}`
  if (ch === '<') return /[A-Za-z/!?]/u.test(value[at + 1] ?? '') ? '\\<' : ch
  if (ch === '&') return REFERENCE_OPENER.test(value.slice(at, at + 40)) ? '\\&' : ch
  return ch
}

export function escapeTitle(title: string): string {
  const value = clean(title)
  const entities = value.includes('&')
    ? value.replace(/&(?=#[0-9]{1,8};|#[xX][0-9a-fA-F]{1,8};|[a-zA-Z][a-zA-Z0-9]{0,31};)/gu, '&amp;') : value
  return entities.replace(/[\\"]/gu, '\\$&')
}

/**
 * A link or image destination: spaces, angle brackets and pipes percent-encoded, parentheses escaped, and every
 * ampersand that opens a character reference escaped, since a reader decodes those before it reads the scheme.
 */
export function destinationText(url: string): string {
  const value = clean(url)
  const pipes = value.includes('|')
  return value.replace(/[ ()<>\\|\n]/gu, (ch, at: number) => {
    switch (ch) {
      // A backslash before punctuation, or before the parenthesis that closes the destination, is escaped itself.
      case '\\': return pipes ? '%5C' : at + 1 === value.length || isAsciiPunctuation(value.charCodeAt(at + 1)) ? '\\\\' : ch
      case '|': return '%7C'
      case ' ': return '%20'
      case '\n': return '%0A'
      case '<': return '%3C'
      case '>': return '%3E'
      default: return `\\${ch}`
    }
  }).replace(/&(?=#[0-9]{1,8};|#[xX][0-9a-fA-F]{1,8};|[a-zA-Z][a-zA-Z0-9]{0,31};)/gu, '&amp;')
}

/** The HTML attributes of `attrs`, for an element this target writes as inline HTML. */
function htmlAttributes(attrs: Attrs | undefined, base: readonly string[] = []): string {
  let out = ''
  if (attrs?.id !== undefined) out += ` id="${escapeAttribute(attrs.id)}"`
  const classes = [...base, ...(attrs?.classes ?? []).filter((name) => !base.includes(name))]
  if (classes.length > 0) out += ` class="${escapeAttribute(classes.join(' '))}"`
  for (const [key, value] of attrs?.keyValues ?? []) {
    if (/^[A-Za-z_:][A-Za-z0-9_.:-]*$/u.test(key) && !/^on/iu.test(key)) out += ` ${key}="${escapeAttribute(value)}"`
  }
  return out
}

export function hasAttributes(attrs: Attrs | undefined): boolean {
  return attrs !== undefined && (attrs.id !== undefined || (attrs.classes?.length ?? 0) > 0 || (attrs.keyValues?.length ?? 0) > 0)
}

const EDGE_SPACE = /^([\p{White_Space}]*)([\s\S]*?)([\p{White_Space}]*)$/u

/**
 * A delimiter run followed by whitespace does not open emphasis (CommonMark 6.2), so the spaces at the edges of the
 * content move outside the delimiters. Content of spaces only has no delimiter form and takes the HTML element.
 */
export function delimited(inner: string, delimiter: string, tag: string): string {
  const [, lead = '', core = '', trail = ''] = EDGE_SPACE.exec(inner) ?? []
  if (core === '') return inner === '' ? '' : `<${tag}>${inner}</${tag}>`
  // A final hard break after a closing delimiter would end the paragraph and read as a backslash.
  if (core.endsWith('\\') && trail.startsWith('\n')) return `${lead}<${tag}>${core}</${tag}>${trail}`
  return `${lead}${delimiter}${core}${delimiter}${trail}`
}

/** The outermost inline list outside link text decides the autolink escapes for every list it writes. */
function enterAutolinkLine(m: MarkdownState, list: readonly Inline[]): boolean {
  if (!m.autolinkCandidates || m.autolinkLine || m.x.linkDepth > 0) return false
  m.autolinkLine = true
  m.autolinks = autolinkEscapes(list, (node) => inlineLiteral(m.x, node), flattenedInlines)
  return true
}

function leaveAutolinkLine(m: MarkdownState): void {
  m.autolinkLine = false
  m.autolinks = undefined
}

/** What stands directly before an inline list: the end of the text, and the inline that wrote it. */
export interface Around { text: string, last: Inline | undefined }

export const NOTHING_AROUND: Around = { text: '', last: undefined }

/** Tells the content of `node` what stands before it, where Markdown writes nothing around that content. */
function passAround(m: MarkdownState, node: Inline, text: string, last: Inline | undefined): void {
  const isMarkless = flattenedInlines(node) !== undefined && !node.attrs?.keyValues?.some(([key]) => key === 'abbr')
  if (isMarkless) m.around = { text, last }
}

/** A mark yields its inline list and resumes with that list's Markdown. */
type InlineWriter = NestedWriter<readonly Inline[]>

export function inlines(m: MarkdownState, list: readonly Inline[]): string {
  return writeNested(list, (nodes) => writeInlines(m, nodes))
}

function* writeInlines(m: MarkdownState, list: readonly Inline[]): InlineWriter {
  descend(m.x)
  const { around } = m
  m.around = NOTHING_AROUND
  const inside = m.inlineLevel > 0
  const leadText = lineLeadText(m, list, inside)
  const previousPairs = m.underscorePairs
  if (list.length > 1) m.underscorePairs = mergedUnderscorePairs(previousPairs, inlineUnderscorePairs(m.x, list))
  const autolinkRoot = enterAutolinkLine(m, list)
  let out = ''
  // The end of the text so far. Only this part is read back: a read of `out` would copy all of it for every inline.
  let tail = ''
  let lastBreak = -1
  let { last } = around
  m.inlineLevel++
  try {
    for (let at = 0; at < list.length; at++) {
      const node = list[at]!
      if (isBreak(node) && isSkippedBreak(list, at, inside)) continue
      const before = tail || around.text
      passAround(m, node, before, last)
      const inline = inlineAt(m, list, at, inside, leadText)
      const own = typeof inline === 'string' ? inline : yield* inline
      const written = seamSafe(node, own, before, last)
      if (node.type === 'hard_break' && written === '\\\n') lastBreak = out.length + tail.length
      const safe = flankingSafe(node, written, before, () => firstCharacter(m, list, at + 1, node))
      tail = bangBeforeLink(tail, safe)
      tail += adjacentTildeFallback(node, before, safe)
      last = lastWritten(node, safe) ?? last
      const settled = settledLength(tail)
      out += tail.slice(0, settled)
      tail = tail.slice(settled)
    }
  } finally {
    m.inlineLevel--
    m.x.depth--
    m.underscorePairs = previousPairs
    if (autolinkRoot) leaveAutolinkLine(m)
  }
  out += tail
  return lastBreak < 0 ? out : terminalBreak(out, lastBreak)
}

/** The last inline of `node` that writes something, also inside flattened nodes, where all of it is `written`. */
function lastWritten(node: Inline, written?: string): Inline | undefined {
  if (written === '') return undefined
  const flattened = flattenedInlines(node)
  if (flattened === undefined) return node.type === 'comment' || (node.type === 'text' && node.value === '') ? undefined : node
  for (let at = flattened.length - 1, child = flattened[at]; child !== undefined; child = flattened[--at]) {
    const last = lastWritten(child)
    if (last !== undefined) return last
  }
  return undefined
}

/** The most characters a check against the next inline reads back, past a run of backslashes. */
const SEAM = 8

/** How much of `tail` no later inline reads; a run of backslashes is cut behind an even number, which keeps its meaning. */
function settledLength(tail: string): number {
  const at = tail.length - SEAM
  if (at <= 0) return 0
  let backslashes = 0
  while (tail[at - 1 - backslashes] === '\\') backslashes++
  return backslashes % 2 === 0 ? at : at - 1
}

/** A literal `!` right before a link would turn the pair into an image, so it takes an escape. */
function bangBeforeLink(out: string, next: string): string {
  if (!next.startsWith('[') || !out.endsWith('!')) return out
  let slashes = 0
  while (out[out.length - 2 - slashes] === '\\') slashes++
  return slashes % 2 === 0 ? `${out.slice(0, -1)}\\!` : out
}

function lineLeadText(m: MarkdownState, list: readonly Inline[], inside: boolean): number {
  return m.verse && !inside ? verseLeadTextIndex(list) : -1
}

/** Whitespace at an outer edge joins runs unless the two edges form a stable emphasis/strong triple run. */
function safeWhitespaceBoundary(left: string, right: string, inner: Inline): boolean {
  const leftEdge = /^\p{White_Space}+$/u.test(left)
  const rightEdge = /^\p{White_Space}+$/u.test(right)
  return (!leftEdge && !rightEdge) || (inner.type === 'strong' && leftEdge && rightEdge)
}

/** The text a sibling contributes beside a nested star run, or undefined when it writes no plain text. */
function siblingText(m: MarkdownState, node: Node | undefined): string | undefined {
  if (node?.type === 'text') return clean(node.value)
  if (node?.type === 'smart_punctuation') return smartText(m.x, node)
  return undefined
}

const blank = (text: string): boolean => /^\p{White_Space}*$/u.test(text)

/**
 * Emitted text on both sides separates nested star runs when the inner run can flank. One side may instead touch the
 * enclosing run's own delimiter (`**a *b***`, carve#8190): the joined run still pairs the inner mark first, as long as
 * the inner run on the text side can pair only one way. Edge whitespace keeps the element (carve#8069).
 */
function separatedByText(m: MarkdownState, list: readonly Inline[], at: number, node: Inline & { children: Inline[] }): boolean {
  const start = siblingText(m, node.children[0]), end = siblingText(m, node.children.at(-1))
  if (!start || !end) return false
  const left = siblingText(m, list[at - 1]), right = siblingText(m, list[at + 1])
  const edge = list === m.starChildren
  const opensWithOuter = edge && at === 0, closesWithOuter = edge && at === list.length - 1
  if (opensWithOuter && closesWithOuter) return false
  if (opensWithOuter) return nonBlank(right) && !/^\p{White_Space}/u.test(start) && closesOnly(end, right)
  if (closesWithOuter) return nonBlank(left) && !/\p{White_Space}$/u.test(end) && opensOnly(left, start)
  return separatedInside(left, right, start, end, node)
}

const nonBlank = (text: string | undefined): text is string => text !== undefined && !blank(text)

function separatedInside(left: string | undefined, right: string | undefined, start: string, end: string, node: Inline): boolean {
  if (!left || !right || !safeWhitespaceBoundary(left, right, node)) return false
  if (/^[\p{L}\p{N}]/u.test(start) && /[\p{L}\p{N}]$/u.test(end)) return true
  return opens(left, start) && closes(end, right)
}

/** The inner run beside text must not pair the other way for any reader, or it could close or open the outer run. */
const opensOnly = (left: string, start: string): boolean =>
  opens(left, start) && !mayFlank(codePointBefore(left, left.length), codePointAt(start, 0), false)

const closesOnly = (end: string, right: string): boolean =>
  closes(end, right) && !mayFlank(codePointBefore(end, end.length), codePointAt(right, 0), true)

const opens = (left: string, start: string): boolean =>
  flanks(codePointBefore(left, left.length), codePointAt(start, 0), true)

const closes = (end: string, right: string): boolean =>
  flanks(codePointBefore(end, end.length), codePointAt(right, 0), false)

/** The Markdown of the inline at `at` of `list`, before the checks against its neighbors' delimiter runs. */
function inlineAt(m: MarkdownState, list: readonly Inline[], at: number, inside: boolean, leadText: number): string | InlineWriter {
  const node = list[at]!
  if (node.type === 'text' && m.verse) return verseText(m, node, !inside && at === leadText)
  if (node.type === 'delete' && adjacentDeletion(list, at)) return element('del', node, ['critic-delete'])
  if ((node.type !== 'emphasis' && node.type !== 'strong') || m.open.length === 0) return dispatch(INLINES, node, m) ?? ''
  return starred(m, list, at, node)
}

function* starred(m: MarkdownState, list: readonly Inline[], at: number, node: EmphasisNode | StrongNode): InlineWriter {
  const previous = m.starSeparated
  m.starSeparated = separatedByText(m, list, at, node)
  try {
    return yield* node.type === 'emphasis' ? delimitedNode(m, node, '*', 'em') : delimitedNode(m, node, '**', 'strong')
  } finally {
    m.starSeparated = previous
  }
}

/** Two emitted tilde runs would join into one GFM delimiter run, even across a node that wrote nothing. */
function adjacentTildeFallback(node: Inline, before: string, written: string): string {
  if ((node.type !== 'delete' && node.type !== 'strike') || !before.endsWith('~~') ||
    !written.startsWith('~~') || !written.endsWith('~~') || written.length <= 4) return written
  return flankingFallback(node, written.slice(2, -2))
}

/** Two deletions with no emitted text between them would join their GFM tilde runs. */
function adjacentDeletion(list: readonly Inline[], at: number): boolean {
  for (const step of [-1, 1]) {
    for (let next = at + step; next >= 0 && next < list.length; next += step) {
      const node = list[next]!
      if (node.type === 'comment' || (node.type === 'text' && node.value === '')) continue
      if (node.type === 'delete') return true
      break
    }
  }
  return false
}

const VISIBLE = /[^ \t\r\n]/u

/**
 * A backslash at the end of the content reads as text, so the last hard break that only whitespace follows in its
 * inline list is `<br>`; with nothing visible before it, an empty comment keeps a lone `<br>` from opening an HTML block.
 */
function terminalBreak(out: string, at: number): string {
  const rest = out.slice(at + 2)
  if (VISIBLE.test(rest)) return out
  const before = out.slice(0, at)
  return `${before}${VISIBLE.test(before) ? '<br>' : '<br><!---->'}${rest}`
}

/** The delimiter run of each mark the export can write with one. */
const MARK_DELIMITERS: Readonly<Record<string, string>> = { emphasis: '*', strong: '**', strike: '~~', delete: '~~' }

/** Whether `node` and `previous` are marks whose delimiters are made of one character. */
function sharesRun(node: Inline, previous: Inline | undefined): boolean {
  return previous !== undefined && MARK_DELIMITERS[previous.type]?.[0] === MARK_DELIMITERS[node.type]![0]
}

/**
 * carve#2045: touching delimiter runs of one character read as one run. The right of two adjacent marks takes its
 * HTML element, unless they are an emphasis and a strong whose joined run can both close the left and open the right.
 */
function seamSafe(node: Inline, written: string, out: string, previous: Inline | undefined): string {
  if (previous !== undefined && MARK_DELIMITERS[node.type] !== undefined && sharesRun(node, previous)) {
    return markSeam(node, written, out, previous)
  }
  const joins = node.type === 'code' && previous?.type === 'code' && written.startsWith('`') && out.endsWith('`')
  return joins ? codeElement(clean(node.value)) : written
}

function markSeam(node: Inline, written: string, out: string, previous: Inline): string {
  const delimiter = MARK_DELIMITERS[node.type]!
  const closing = MARK_DELIMITERS[previous.type]!
  if (!written.startsWith(delimiter) || !out.endsWith(closing)) return written
  const [, lead = '', core = '', trail = ''] = EDGE_SPACE.exec(written) ?? []
  if (lead !== '' || !core.endsWith(delimiter) || core.length <= delimiter.length * 2) return written
  // The left mark may itself end in a combined emphasis/strong run. Joining another star run can re-pair all of it.
  if (closing[0] === '*' && out.charCodeAt(out.length - closing.length - 1) === 42) {
    return `${flankingFallback(node, core.slice(delimiter.length, -delimiter.length))}${trail}`
  }
  const outside = codePointBefore(out, out.length - closing.length)
  if (closing !== delimiter && joinedRunFlanks(outside, codePointAt(core, delimiter.length))) return written
  return `${flankingFallback(node, core.slice(delimiter.length, -delimiter.length))}${trail}`
}

/** A run joined from `*` and `**` (the rule of 3 lets it split) works only where it can both open and close. */
function joinedRunFlanks(before: string, after: string): boolean {
  return flanks(before, after, true) && flanks(before, after, false)
}

/** The first character the inlines from `from` on would write, without reporting anything twice. */
function firstCharacter(m: MarkdownState, list: readonly Inline[], from: number, previous: Inline): string {
  for (let at = from; at < list.length; at++) {
    const node = list[at]!
    if (node.type === 'comment' || (node.type === 'text' && node.value === '')) continue
    // The right of two adjacent marks on one delimiter character takes its HTML element where the run fails (`seamSafe`).
    if (MARK_DELIMITERS[node.type] !== undefined && sharesRun(node, previous)) return '<'
    return leadingCharacter(m, node)
  }
  return ''
}

function leadingCharacter(m: MarkdownState, node: Inline): string {
  if (node.type === 'text') return codePointAt(node.value, 0)
  if (node.type === 'soft_break' || node.type === 'hard_break') return '\n'
  if (node.type === 'code') return '`'
  if (node.type === 'smart_punctuation') return codePointAt(smartText(m.x, node), 0)
  if (node.type === 'link' && commentDeniedLink(m.x, node)) return codePointAt(commentLinkText(m.x, node), 0)
  if (node.type === 'autolink' && commentDeniedAutolink(m.x, node)) return codePointAt(node.text ?? node.href, 0)
  if (node.type === 'link' || node.type === 'image' || node.type === 'autolink') return '['
  // Every other inline starts with markup or a letter of its own; a letter stands for both.
  return 'a'
}

/** C2-H-043: the text of a line-block line, escaped as a whole, with U+00A0 where the HTML render writes `&nbsp;`. */
function verseText(m: MarkdownState, node: Inline & { type: 'text' }, lead: boolean): string {
  const value = clean(node.value)
  const paired = m.underscorePairs?.get(node) ?? (value.includes('_') ? pairedUnderscores(value) : new Set<number>())
  const label = m.x.linkDepth > 0
  const autolinks = autolinksOf(m, node)
  return verseSpacing(value, lead, '\u00a0', (part, from) => {
    let out = ''
    for (let at = from; at < from + part.length; at++) {
      out += autolinks?.has(at) === true ? autolinkEscape(value[at]!) : escapedCharacter(value, at, label, paired)
    }
    return out
  })
}

export function verseLine(m: MarkdownState, list: readonly Inline[]): string {
  m.verse = true
  try {
    return inlines(m, list)
  } finally {
    m.verse = false
  }
}

export function singleLine<T>(m: MarkdownState, run: () => T): T {
  m.singleLine++
  try {
    return run()
  } finally {
    m.singleLine--
  }
}

function* element(tag: string, node: Node & { children: Inline[] }, base: readonly string[] = []): InlineWriter {
  return `<${tag}${htmlAttributes(node.attrs, base)}>${yield node.children}</${tag}>`
}

/** An HTML mark separates its children's Markdown runs from enclosing runs. */
function* htmlMark(m: MarkdownState, tag: string, node: Node & { children: Inline[] }): InlineWriter {
  const boundary = m.htmlBoundary
  m.htmlBoundary = true
  try {
    return yield* element(tag, node)
  } finally {
    m.htmlBoundary = boundary
  }
}

/**
 * Adjacent star runs can pair in a different order from the source marks (carve#7048). For carve#8039, #8057 and
 * #8190, flanking text on at least one side of a nested opposite mark separates the runs, so CommonMark reads the
 * original hierarchy. Keep the HTML fallback when both edges touch, as in `{*{/{/x/}/}*}`.
 */
function* delimitedNode(m: MarkdownState, node: Node & { children: Inline[] }, delimiter: string, tag: string): InlineWriter {
  const star = delimiter === '*' || delimiter === '**'
  if (hasAttributes(node.attrs) || (star ? starClashes(m, delimiter) : m.open.includes(delimiter))) return yield* htmlMark(m, tag, node)
  m.open.push(delimiter)
  const previousCombinedStrong = m.combinedStrong
  const previousChildren = m.starChildren
  m.starChildren = star ? node.children : undefined
  m.combinedStrong = delimiter === '*' && node.children.length === 1 && node.children[0]?.type === 'strong'
  try {
    return delimited(yield node.children, delimiter, tag)
  } finally {
    m.combinedStrong = previousCombinedStrong
    m.starChildren = previousChildren
    m.open.pop()
  }
}

function starClashes(m: MarkdownState, delimiter: string): boolean {
  return (m.open.includes('*') && !(delimiter === '**' && (m.combinedStrong || m.starSeparated))) ||
    (m.open.includes('**') && !(delimiter === '*' && (m.htmlBoundary || m.starSeparated)))
}

/** GFM deletion delimiters cannot keep empty content or whitespace at the deleted span's edges. */
function* deletion(m: MarkdownState, node: Node & { children: Inline[] }): InlineWriter {
  if (hasAttributes(node.attrs) || m.open.includes('~~')) return yield* element('del', node, ['critic-delete'])
  m.open.push('~~')
  try {
    const body = yield node.children
    if (body === '' || SPACE.test(body[0] ?? '') || SPACE.test(body.at(-1) ?? '')) {
      return `<del class="critic-delete">${body}</del>`
    }
    return delimited(body, '~~', 'del')
  } finally {
    m.open.pop()
  }
}

const SPACE = /[\p{White_Space}]/u
const PUNCTUATION = /[\p{P}\p{S}]/u
const UNICODE_P = /\p{P}/u
const EVERY_READER = 7

/**
 * carve#7180: a bit per reader that counts the code point `ch` as punctuation. CommonMark 0.31 (1) counts Unicode P
 * and S; cmark-gfm 0.29 (2, GitHub) only ASCII punctuation and P; micromark (4, the GFM importer) tests one UTF-16
 * unit, so an astral character is a letter there.
 */
function punctuationReaders(ch: string): number {
  if (ch === '' || !PUNCTUATION.test(ch)) return 0
  if (ch.charCodeAt(0) < 0x80) return EVERY_READER
  return 1 | (UNICODE_P.test(ch) ? 2 : 0) | (ch.length === 1 ? 4 : 0)
}

function isEdge(ch: string): boolean {
  return ch === '' || SPACE.test(ch)
}

/** The code point that ends at `at` in `value`, empty at the start. */
function codePointBefore(value: string, at: number): string {
  const code = at >= 2 ? value.codePointAt(at - 2) : undefined
  return code !== undefined && code > 0xffff ? value.slice(at - 2, at) : value[at - 1] ?? ''
}

/** The code point that starts at `at` in `value`, empty past the end. */
function codePointAt(value: string, at: number): string {
  const code = value.codePointAt(at)
  return code === undefined ? '' : value.slice(at, code > 0xffff ? at + 2 : at + 1)
}

/**
 * CommonMark 6.2: whether a run between `before` and `after` (empty at a line edge) can open or close for every
 * reader; each reader that counts the inside character as punctuation needs punctuation or an edge outside.
 */
function flanks(before: string, after: string, opening: boolean): boolean {
  const inside = opening ? after : before
  const outside = opening ? before : after
  if (isEdge(inside)) return false
  const insidePunctuation = punctuationReaders(inside)
  if (insidePunctuation === 0 || isEdge(outside)) return true
  return (insidePunctuation & ~punctuationReaders(outside)) === 0
}

/** Whether some reader lets a run between `before` and `after` open (or close); `flanks` asks that every reader does. */
function mayFlank(before: string, after: string, opening: boolean): boolean {
  const inside = opening ? after : before
  const outside = opening ? before : after
  if (isEdge(inside)) return false
  return isEdge(outside) || (punctuationReaders(inside) & ~punctuationReaders(outside)) !== EVERY_READER
}

/**
 * A delimiter run written next to a letter on one side and punctuation inside does not flank (CommonMark 6.2), so
 * such an emphasis is written with its HTML element instead.
 */
function flankingSafe(node: Inline, written: string, out: string, next: () => string): string {
  const run = markRun(node, written)
  if (run === undefined) return written
  const { lead, core, trail } = run
  const before = lead === '' ? codePointBefore(out, out.length) : codePointBefore(lead, lead.length)
  const after = trail === '' ? next() : codePointAt(trail, 0)
  const nestedStrong = node.type === 'emphasis' && core.startsWith('**') && core.endsWith('**')
  const openingInside = nestedStrong ? codePointAt(core, 2) : codePointAt(core, 0)
  const closingInside = nestedStrong ? codePointBefore(core, core.length - 2) : codePointBefore(core, core.length)
  const opens = flanks(before, openingInside, true)
  if (opens && flanks(closingInside, after, false)) return written
  return `${lead}${flankingFallback(node, core)}${trail}`
}

/** carve#7182: the delimited run of a mark and the edge spaces `delimited` moved outside it. */
function markRun(node: Inline, written: string): { lead: string, core: string, trail: string } | undefined {
  const delimiter = MARK_DELIMITERS[node.type]
  if (delimiter === undefined) return undefined
  const bare = written.startsWith(delimiter) && written.endsWith(delimiter)
  const [, lead = '', run = '', trail = ''] = bare ? [written, '', written, ''] : EDGE_SPACE.exec(written) ?? []
  if (!run.startsWith(delimiter) || !run.endsWith(delimiter) || run.length <= delimiter.length * 2) return undefined
  return { lead, core: run.slice(delimiter.length, -delimiter.length), trail }
}

function flankingFallback(node: Inline, core: string): string {
  if (node.type === 'delete') return `<del class="critic-delete">${core}</del>`
  const tag = node.type === 'emphasis' ? 'em' : node.type === 'strong' ? 'strong' : 'del'
  return `<${tag}>${core}</${tag}>`
}

/**
 * Markdown reads the text between two HTML tags, so every ASCII punctuation character is a reference there; an empty
 * comment around a line break keeps the line from opening a block, and after `@` from forming an autolink.
 */
function codeElement(content: string): string {
  return `<code>${content.replace(/[\n\t\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/gu, (ch) =>
    ch === '\n' ? '<!---->&#10;<!---->' : `&#${ch.charCodeAt(0)};${ch === '@' ? '<!---->' : ''}`)}</code>`
}

/** A code span whose fence is longer than any backtick run inside; a tab or a line break needs the HTML element. */
function codeSpan(value: string, inCell: boolean): string {
  const content = clean(value)
  if (content === '') return '<code></code>'
  // In a table cell `\|` takes the element too: readers disagree on which backslash of `\\|` keeps the pipe in the cell.
  if (/[\n\t]/u.test(content) || (inCell && content.includes('\\|'))) return codeElement(content)
  let longest = 0
  for (const match of content.matchAll(/`+/gu)) longest = Math.max(longest, match[0].length)
  const fence = '`'.repeat(longest + 1)
  const spaced = content.startsWith(' ') && content.endsWith(' ') && /[^ ]/u.test(content)
  const pad = content.startsWith('`') || content.endsWith('`') || spaced
  return pad ? `${fence} ${content} ${fence}` : `${fence}${content}${fence}`
}

const MATH_BLOCK_OPENER = /(%[^%\n]*)?\n[ \t]*(?=>|(?:[*+-]|#{1,6}|1[.)])[ \t\n]|[=-]+[ \t]*\n|[*_-]{3}|```|~~~)/gu

/**
 * A math reader decodes no reference, so the value stays as it is. An empty TeX group writes nothing and keeps a `<` from
 * opening a tag. A line that would open a block joins the line above, as TeX reads a line break as a space. After a `%`,
 * which can start a comment, the line break stays. TeX allows no blank line in a formula, and Markdown would end it there.
 */
function mathText(value: string): string {
  const lines = clean(value).replace(/\n(?:[ \t]*\n)+/gu, '\n')
  return lines.replace(/<(?=[A-Za-z!?/])/gu, '<{}').replace(MATH_BLOCK_OPENER, (opener: string, comment?: string) =>
    comment === undefined ? ' ' : `${opener}{}`)
}

function linkDestination(m: MarkdownState, href: string, node: Node): string {
  const allowed = allowedDestination(m.x, stripBidi(clean(href)), node)
  if (allowed.startsWith('#')) {
    const slug = m.slugs.get(safeDecode(allowed.slice(1)))
    if (slug !== undefined) return `#${slug}`
  }
  return destinationText(allowed)
}

function safeDecode(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

/** The Markdown title of a link or image: its own, its definition's, or its `title` attribute, as 0.1 wrote it. */
function linkTitle(m: MarkdownState, node: LinkNode | ImageNode, key: string | undefined): string | undefined {
  const definition = m.x.resolution.definitionOf.get(node) ?? m.x.resolution.definitions.get(key ?? '')
  return node.tooltip ?? definition?.tooltip
    ?? node.attrs?.keyValues?.find(([name]) => name === 'title')?.[1]
    ?? definition?.attrs?.keyValues?.find(([name]) => name === 'title')?.[1]
}

function* link(m: MarkdownState, node: LinkNode): InlineWriter {
  const key = node.key
  if (key !== undefined && isUnresolved(node)) return `[${yield node.children}\\]${escapeText(referenceLabel(node, key))}`
  if (commentDeniedLink(m.x, node)) {
    allowedDestination(m.x, node.href ?? '', node)
    return escapeText(commentLinkText(m.x, node), m.x.linkDepth > 0, m.underscorePairs?.get(node), autolinksOf(m, node))
  }
  if (m.x.linkDepth > 0) return yield node.children
  const destination = linkDestination(m, node.href ?? '', node)
  m.x.linkDepth++
  const text = linkText(yield node.children)
  m.x.linkDepth--
  return `[${text}]${targetText(destination, linkTitle(m, node, key))}`
}

/** The parentheses of a link or image. A title behind an empty destination would read as the destination. */
function targetText(destination: string, title: string | undefined): string {
  return title === undefined ? `(${destination})` : `(${destination === '' ? '<>' : destination} "${escapeTitle(title)}")`
}

export function image(m: MarkdownState, node: ImageNode): string {
  const key = node.key
  const alt = escapeText(node.alt ?? '', true)
  if (key !== undefined && isUnresolved(node)) return `![${alt}\\]${escapeText(referenceLabel(node, key))}`
  const src = destinationText(allowedDestination(m.x, stripBidi(clean(node.src ?? '')), node))
  return `![${alt}]${targetText(src, linkTitle(m, node, key))}`
}

export function autolink(m: MarkdownState, node: AutolinkNode): string {
  const label = clean(node.text ?? node.href)
  if (m.x.linkDepth > 0) return escapeText(label, false, m.underscorePairs?.get(node))
  const href = allowedDestination(m.x, stripBidi(clean(node.href)), node)
  if (commentDeniedAutolink(m.x, node)) return escapeText(label, false, m.underscorePairs?.get(node), autolinksOf(m, node))
  const title = node.attrs?.keyValues?.find(([name]) => name === 'title')?.[1]
  if (title !== undefined) return `[${linkText(escapeText(label))}]${targetText(destinationText(href), title)}`
  if (href === label && /^[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s\\]+$/u.test(label)) return `<${label}>`
  if (href === `mailto:${label}` && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u.test(label)) return `<${label}>`
  return `[${linkText(escapeText(label))}](${destinationText(href)})`
}

function autolinksOf(m: MarkdownState, node: Inline): ReadonlySet<number> | undefined {
  return m.x.linkDepth > 0 ? undefined : m.autolinks?.get(node)
}

/** C2-H-126: a mention or a tag is a link where `social` gives a URL for it, as in the HTML render. */
function social(m: MarkdownState, node: MentionNode | TagNode, name: string, label: string): string {
  const url = m.x.linkDepth > 0 || !m.x.linksAllowed ? null : socialUrl(m.x.social, node.type, name)
  if (url === null) return escapeText(label, false, m.underscorePairs?.get(node), autolinksOf(m, node))
  return `[${linkText(escapeText(label, true))}](${linkDestination(m, url, node)})`
}

/** The key of the abbreviation that is all of `nodes`, also inside marks and links, whose content stays in place. */
function soleAbbreviation(nodes: readonly Inline[]): string | undefined {
  for (let list = nodes; list.length === 1;) {
    const node = list[0]!
    if (node.type === 'abbreviation') return node.key
    const flattened = flattenedInlines(node)
    if (flattened !== undefined) list = flattened
    else if (isInlineParent(node) && node.type !== 'inline_footnote' && !(node.type === 'link' && isUnresolved(node))) list = node.children
    else return undefined
  }
  return undefined
}

const INLINES: NodeHandlers<string | InlineWriter, MarkdownState> = {
  text: (node, m) => escapeText(node.value, m.x.linkDepth > 0, m.underscorePairs?.get(node), autolinksOf(m, node)),
  emphasis: (node, m) => delimitedNode(m, node, '*', 'em'),
  strong: (node, m) => delimitedNode(m, node, '**', 'strong'),
  strike: (node, m) => delimitedNode(m, node, '~~', 'del'),
  underline: (node) => element('u', node),
  subscript: (node) => element('sub', node),
  superscript: (node) => element('sup', node),
  highlight: (node) => element('mark', node),
  insert: (node) => element('ins', node),
  delete: (node, m) => deletion(m, node),
  small_caps: (node) => element('span', node, ['smallcaps']),
  span: function* (node, m) {
    const abbr = node.attrs?.keyValues?.find(([key]) => key === 'abbr')?.[1]
    if (abbr === undefined) return yield node.children
    m.abbrDepth++
    let inner: string
    try {
      inner = yield node.children
    } finally {
      m.abbrDepth--
    }
    if (abbr === '' || !drawDerived(m.x, node, abbr)) return inner
    const term = soleAbbreviation(node.children)
    if (term !== undefined) m.usedExpansions.add(expansionKey(term, abbr))
    return `<abbr title="${escapeAttribute(abbr)}">${inner}</abbr>`
  },
  code: (node, m) => codeSpan(node.value, m.inCell),
  literal_inline: (node, m) => escapeText(node.value, m.x.linkDepth > 0, m.underscorePairs?.get(node), autolinksOf(m, node)),
  math: (node, _m) => {
    const value = mathText(node.value)
    const number = node.display && node.number !== undefined ? ` ${escapeText(node.numberPrefix ?? '')} ${node.number}` : ''
    return `${node.display ? `$$${value}$$` : `$${value}$`}${number}`
  },
  link: (node, m) => link(m, node),
  image: (node, m) => image(m, node),
  autolink: (node, m) => autolink(m, node),
  xref: (node, m) => {
    const { text, resolved } = xrefText(m.x, node)
    if (!resolved) {
      const fallback = `</#${escapeHtml(node.key)}>`
      return m.x.linkDepth > 0 ? fallback.replace(/[\\\[\]]/gu, '\\$&') : fallback
    }
    const slug = m.slugs.get(safeDecode((node.href ?? '').slice(1)))
    if (m.x.linkDepth > 0 || slug === undefined) return escapeText(text)
    return `[${linkText(escapeText(text))}](#${slug})`
  },
  footnote_ref: (node, m) => {
    const label = noteLabel(m.x, node, m.footnotes)
    if (label === undefined) return `\\[^${escapeHtml(node.key).replaceAll('\\', '\\\\')}\\]`
    return `[^${escapeHtml(gfmLabel(m, label))}]`
  },
  inline_footnote: function* (node, m) {
    const written = m.inlineNotes.get(node)
    if (written !== undefined) return `[^${written.key}]`
    while (m.reservedFootnoteKeys.has(String(m.nextInlineNote))) m.nextInlineNote++
    const key = String(m.nextInlineNote++)
    m.reservedFootnoteKeys.add(key)
    const depth = m.x.linkDepth
    m.x.linkDepth = 0
    try {
      const definition = withMarker(`[^${key}]: `, `${paragraphText(yield node.children)}\n\n`, 4)
      m.inlineNotes.set(node, { key, definition })
      return `[^${key}]`
    } finally {
      m.x.linkDepth = depth
    }
  },
  abbreviation: (node, m) => {
    const term = escapeHtml(node.key)
    const expansion = node.expansion ?? m.x.resolution.expansionOf.get(node)
    if (m.abbrDepth > 0 || expansion === undefined) return term
    if (!drawDerived(m.x, node, expansion)) return term
    m.usedExpansions.add(expansionKey(node.key, expansion))
    return `<abbr title="${escapeAttribute(expansion)}">${term}</abbr>`
  },
  ruby: function* (node) {
    let pairs = ''
    for (const { base, annotation } of node.pairs) pairs += `${yield base}<rp>(</rp><rt>${yield annotation}</rt><rp>)</rp>`
    return `<ruby${htmlAttributes(node.attrs)}>${pairs}</ruby>`
  },
  raw_inline: (node, m) => {
    if (node.format !== 'html') {
      rawDropped(m.x, node, false)
      return ''
    }
    loss(m.x, node, 'raw-html-escaped', 'Escaped raw HTML in Markdown')
    return escapeRawHtml(node.value)
  },
  symbol: (node, m) => escapeText(`:${node.name}:`, false, m.underscorePairs?.get(node), autolinksOf(m, node)),
  mention: (node, m) => social(m, node, node.target, node.label ?? `@${node.target}`),
  tag: (node, m) => social(m, node, node.name, `#${node.name}`),
  inline_extension: function* (node) {
    return yield node.name.includes('.') && node.fallback !== undefined ? node.fallback : node.children
  },
  critic_comment: (node, _m) => `<span class="critic-comment">${escapeText(node.value)}</span>`,
  caption_number: (node, _m) => node.n === undefined ? '#' : String(node.n),
  citation_group: (node, m) => escapeText(node.raw, false, m.underscorePairs?.get(node), autolinksOf(m, node)),
  smart_punctuation: (node, m) => escapeText(smartText(m.x, node)),
  non_breaking_space: (_node, _m) => ' ',
  soft_break: (_node, m) => m.singleLine > 0 ? ' ' : '\n',
  hard_break: (_node, m) => m.singleLine > 0 ? '<br>' : '\\\n',
  comment: (_node, _m) => '',
}
