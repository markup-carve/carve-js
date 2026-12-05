// The Markdown export: CommonMark with the GFM tables, task lists, strikethrough and footnotes. What Markdown cannot
// spell falls back to inline HTML (escaped where it is author content) or flattens, and the flattening is reported.
import { maxOf } from '../arrays.ts'
import { trimSpaceTabEnd } from '../source.ts'
import {
  type Attrs, type Block, type CaptionNode, type CodeBlockNode, type DocumentNode, type HeadingNode, type ImageNode, type Inline,
  type InlineFootnoteNode, type LinkNode, type ListNode, type MentionNode, type Node, type NodeHandlers, SOURCE_ORDER,
  type TableCellNode, type TableNode, type TableRowNode, forEachSlot,
  type TagNode,
} from '../ast.ts'
import { socialUrl } from '../social.ts'
import { write } from '../write.ts'
import { verseLeadTextIndex, verseSpacing } from '../verse.ts'
import { listTableAsTable, listTableDivAsTable, listTableSpanSource } from './list-table.ts'
import { autolinkEscapes, isCandidate } from './markdown-autolinks.ts'
import {
  allowedDestination, commentDeniedLink, commentLinkText, dispatch, drawDerived, eachNode, type Exporter, footnoteDefinitions, insideLink,
  isSkippedBreak, isUnresolved, loss, nested, noteNumber, plainInlineText, profileAdmitsBlock, rawDropped, referenceLabel,
  smartText, stripBidi, unexpandedInclude, xrefText,
} from './common.ts'

interface MarkdownState {
  x: Exporter
  /** Heading slugs by the id the document gave each heading: GFM has no id syntax, so a link uses the GFM slug. */
  slugs: Map<string, string>
  footnotes: Set<string>
  reservedFootnoteKeys: Set<string>
  inlineNotes: Map<InlineFootnoteNode, { key: string, definition: string }>
  nextInlineNote: number
  referenced: Set<string>
  abbrDepth: number
  /** Above 0 while the children of an inline node are written. */
  inlineLevel: number
  /** The delimiter runs open around the inline being written. */
  open: string[]
  /** An inline HTML mark separates the current run from its enclosing run. */
  htmlBoundary: boolean
  /** The current emphasis contains exactly one strong child, so their stars may form one run. */
  combinedStrong: boolean
  /** Inside a table cell or a heading, which hold one line: a hard break is `<br>` and a soft break a space. */
  singleLine: number
  /** Literal underscores that could pair across flattened inline nodes. */
  underscorePairs: Map<Inline, ReadonlySet<number>> | undefined
  /** Whether any text of the document could open a GFM autolink, so a document without one skips the line views. */
  autolinkCandidates: boolean
  /** Literal `:`, `.` and `@` that would open a GFM autolink, decided once per outermost inline list. */
  autolinks: Map<Inline, ReadonlySet<number>> | undefined
  autolinkLine: boolean
  /** Inside a line of a line block, whose spaces keep their columns (C2-H-043). */
  verse: boolean
  /** A block quote keeps its authored empty lines after raw HTML, as the 0.1 exporter did. */
  quoteDepth: number
  /** The opt-in 0.1 Markdown carrier mode. */
  roundtrip: boolean
  /** Number of carried colon fences around the current block. */
  carrierDepth: number
  /** Admonition carrier pairs the current GFM importer can restore around this block. */
  admonitionDepth: number
}

function isLineSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10
}

// Only ASCII spaces, tabs and line feeds are trimmed: a no-break space or other Unicode space is content (carve#6438).
function trimEndLine(text: string): string {
  let end = text.length
  while (end > 0 && isLineSpace(text.charCodeAt(end - 1))) end--
  return text.slice(0, end)
}

function trimLine(text: string): string {
  let start = 0
  while (start < text.length && isLineSpace(text.charCodeAt(start))) start++
  return trimEndLine(text.slice(start))
}

/** Drops what the target cannot carry: CR, DEL and the C1 range. The other C0 controls are content. */
function clean(text: string): string {
  return text.replace(/[\r\u007f-\u009f]/gu, '')
}

function escapeHtml(text: string): string {
  return clean(text).replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}

function escapeRawHtml(text: string): string {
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
function escapeText(text: string, label = false, across?: ReadonlySet<number>, autolinks?: ReadonlySet<number>): string {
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

/** The literal text an inline emits without a Markdown or HTML boundary. */
function inlineLiteral(node: Inline): string | undefined {
  if (node.type === 'text' || node.type === 'literal_inline') return clean(node.value)
  if (node.type === 'mention') return clean(node.label ?? `@${node.target}`)
  if (node.type === 'tag') return clean(`#${node.name}`)
  if (node.type === 'citation_group') return clean(node.raw)
  if (node.type === 'symbol') return `:${clean(node.name)}:`
  return undefined
}

/** A view of literal text across flattened nodes, with each underscore mapped back to its node. */
function inlineUnderscorePairs(list: readonly Inline[]): Map<Inline, ReadonlySet<number>> | undefined {
  const marks: { node: Inline, local: number, global: number }[] = []
  let view = ''
  const visit = (children: readonly Inline[]): void => {
    for (const node of children) {
      const value = inlineLiteral(node)
      if (value === undefined) {
        nonliteral(node)
        continue
      }
      for (let at = value.indexOf('_'); at !== -1; at = value.indexOf('_', at + 1)) {
        marks.push({ node, local: at, global: view.length + at })
      }
      view += value
    }
  }
  const nonliteral = (node: Inline): void => {
    if (node.type === 'soft_break' || node.type === 'hard_break') view += '\n'
    else if (node.type === 'raw_inline') view += node.format === 'html' ? escapeRawHtml(node.value).replace(/\\_/gu, '~') : ''
    else if (node.type === 'comment') return
    else if ('children' in node && Array.isArray(node.children)) {
      const flattened = flattenedInlines(node) !== undefined
      if (!flattened) view += '~'
      visit(node.children as Inline[])
      if (!flattened) view += '~'
    }
    // A generated inline may end in punctuation. Treat its unknown edge as punctuation so literal marks cannot pair.
    else view += '~'
  }
  visit(list)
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

function escapeTitle(title: string): string {
  const value = clean(title)
  const entities = value.includes('&')
    ? value.replace(/&(?=#[0-9]{1,8};|#[xX][0-9a-fA-F]{1,8};|[a-zA-Z][a-zA-Z0-9]{0,31};)/gu, '&amp;') : value
  return entities.replace(/[\\"]/gu, '\\$&')
}

/**
 * A link or image destination: spaces, angle brackets and pipes percent-encoded, parentheses escaped, and every
 * ampersand that opens a character reference escaped, since a reader decodes those before it reads the scheme.
 */
function destinationText(url: string): string {
  const value = clean(url)
  const pipes = value.includes('|')
  return value.replace(/[ ()<>\\|\n]/gu, (ch) => {
    switch (ch) {
      case '\\': return pipes ? '%5C' : ch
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

function hasAttributes(attrs: Attrs | undefined): boolean {
  return attrs !== undefined && (attrs.id !== undefined || (attrs.classes?.length ?? 0) > 0 || (attrs.keyValues?.length ?? 0) > 0)
}

const EDGE_SPACE = /^([\p{White_Space}]*)([\s\S]*?)([\p{White_Space}]*)$/u

/**
 * A delimiter run followed by whitespace does not open emphasis (CommonMark 6.2), so the spaces at the edges of the
 * content move outside the delimiters. Content of spaces only has no delimiter form and takes the HTML element.
 */
function delimited(inner: string, delimiter: string, tag: string): string {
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
  m.autolinks = autolinkEscapes(list, inlineLiteral, flattenedInlines)
  return true
}

function leaveAutolinkLine(m: MarkdownState): void {
  m.autolinkLine = false
  m.autolinks = undefined
}

function inlines(m: MarkdownState, list: readonly Inline[]): string {
  return nested(m.x, () => {
    const inside = m.inlineLevel > 0
    const leadText = lineLeadText(m, list, inside)
    const previousPairs = m.underscorePairs
    if (list.length > 1) m.underscorePairs = mergedUnderscorePairs(previousPairs, inlineUnderscorePairs(list))
    const autolinkRoot = enterAutolinkLine(m, list)
    let out = ''
    let lastBreak = -1
    m.inlineLevel++
    try {
      for (let at = 0; at < list.length; at++) {
        const node = list[at]!
        if ((node.type === 'soft_break' || node.type === 'hard_break') && isSkippedBreak(list, at, inside)) continue
        const own = inlineAt(m, list, at, inside, leadText)
        const written = MARK_DELIMITERS[node.type] === undefined ? own : seamSafe(node, own, out, list, at)
        if (node.type === 'hard_break' && written === '\\\n') lastBreak = out.length
        const safe = flankingSafe(node, written, out, () => firstCharacter(m, list, at + 1, node))
        out += node.type === 'delete' || node.type === 'strike' ? adjacentTildeFallback(node, out, safe) : safe
      }
    } finally {
      m.inlineLevel--
      m.underscorePairs = previousPairs
      if (autolinkRoot) leaveAutolinkLine(m)
    }
    return lastBreak < 0 ? out : terminalBreak(out, lastBreak)
  })
}

function lineLeadText(m: MarkdownState, list: readonly Inline[], inside: boolean): number {
  return m.verse && !inside ? verseLeadTextIndex(list) : -1
}

/** The Markdown of the inline at `at` of `list`, before the checks against its neighbors' delimiter runs. */
function inlineAt(m: MarkdownState, list: readonly Inline[], at: number, inside: boolean, leadText: number): string {
  const node = list[at]!
  if (node.type === 'text' && m.verse) return verseText(m, node, !inside && at === leadText)
  if (node.type === 'delete' && adjacentDeletion(list, at)) return element(m, 'del', node, ['critic-delete'])
  return inline(m, node)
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

/** The sibling before `at`, past comments and empty text, which write nothing. */
function previousSibling(list: readonly Inline[], at: number): Inline | undefined {
  for (let before = at - 1; before >= 0; before--) {
    const node = list[before]!
    if (node.type !== 'comment' && !(node.type === 'text' && node.value === '')) return node
  }
  return undefined
}

/** Whether `node` and `previous` are marks whose delimiters are made of one character. */
function sharesRun(node: Inline, previous: Inline | undefined): boolean {
  return previous !== undefined && MARK_DELIMITERS[previous.type]?.[0] === MARK_DELIMITERS[node.type]![0]
}

/**
 * carve#2045: touching delimiter runs of one character read as one run. The right of two adjacent marks takes its
 * HTML element, unless they are an emphasis and a strong whose joined run can both close the left and open the right.
 */
function seamSafe(node: Inline, written: string, out: string, list: readonly Inline[], at: number): string {
  const previous = previousSibling(list, at)
  if (!sharesRun(node, previous)) return written
  const delimiter = MARK_DELIMITERS[node.type]!
  const closing = MARK_DELIMITERS[previous!.type]!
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

function verseLine(m: MarkdownState, list: readonly Inline[]): string {
  m.verse = true
  try {
    return inlines(m, list)
  } finally {
    m.verse = false
  }
}

function singleLine<T>(m: MarkdownState, run: () => T): T {
  m.singleLine++
  try {
    return run()
  } finally {
    m.singleLine--
  }
}

function quoted<T>(m: MarkdownState, run: () => T): T {
  m.quoteDepth++
  try {
    return run()
  } finally {
    m.quoteDepth--
  }
}

function element(m: MarkdownState, tag: string, node: Node & { children: Inline[] }, base: readonly string[] = []): string {
  return `<${tag}${htmlAttributes(node.attrs, base)}>${inlines(m, node.children)}</${tag}>`
}

/** An HTML mark separates its children's Markdown runs from enclosing runs. */
function htmlMark(m: MarkdownState, tag: string, node: Node & { children: Inline[] }): string {
  const boundary = m.htmlBoundary
  m.htmlBoundary = true
  try {
    return element(m, tag, node)
  } finally {
    m.htmlBoundary = boundary
  }
}

/** Adjacent star runs can pair in a different order from the source marks. */
function delimitedNode(m: MarkdownState, node: Node & { children: Inline[] }, delimiter: string, tag: string): string {
  const star = delimiter === '*' || delimiter === '**'
  const clashes = star
    ? (m.open.includes('*') && !(delimiter === '**' && m.combinedStrong)) ||
      (m.open.includes('**') && !(delimiter === '*' && m.htmlBoundary))
    : m.open.includes(delimiter)
  if (hasAttributes(node.attrs) || clashes) return htmlMark(m, tag, node)
  m.open.push(delimiter)
  const previousCombinedStrong = m.combinedStrong
  m.combinedStrong = delimiter === '*' && node.children.length === 1 && node.children[0]?.type === 'strong'
  try {
    return delimited(inlines(m, node.children), delimiter, tag)
  } finally {
    m.combinedStrong = previousCombinedStrong
    m.open.pop()
  }
}

/** GFM deletion delimiters cannot keep empty content or whitespace at the deleted span's edges. */
function deletion(m: MarkdownState, node: Node & { children: Inline[] }): string {
  if (hasAttributes(node.attrs) || m.open.includes('~~')) return element(m, 'del', node, ['critic-delete'])
  m.open.push('~~')
  try {
    const body = inlines(m, node.children)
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

/** A code span whose fence is longer than any backtick run inside; a tab or a line break needs the HTML element. */
function codeSpan(value: string): string {
  const content = clean(value)
  if (content === '') return '<code></code>'
  // Markdown reads the text between two HTML tags, so every ASCII punctuation character is a reference there; an
  // empty comment around a line break keeps the line from opening a block, and after `@` from forming an autolink.
  if (/[\n\t]/u.test(content)) {
    return `<code>${content.replace(/[\n\t\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/gu, (ch) =>
      ch === '\n' ? '<!---->&#10;<!---->' : `&#${ch.charCodeAt(0)};${ch === '@' ? '<!---->' : ''}`)}</code>`
  }
  let longest = 0
  for (const match of content.matchAll(/`+/gu)) longest = Math.max(longest, match[0].length)
  const fence = '`'.repeat(longest + 1)
  const spaced = content.startsWith(' ') && content.endsWith(' ') && /[^ ]/u.test(content)
  const pad = content.startsWith('`') || content.endsWith('`') || spaced
  return pad ? `${fence} ${content} ${fence}` : `${fence}${content}${fence}`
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

function link(m: MarkdownState, node: LinkNode): string {
  const key = node.key
  if (key !== undefined && isUnresolved(node)) return `[${inlines(m, node.children)}\\]${escapeText(referenceLabel(node, key))}`
  if (commentDeniedLink(m.x, node)) {
    allowedDestination(m.x, node.href ?? '', node)
    return escapeText(commentLinkText(m.x, node))
  }
  if (m.x.linkDepth > 0) return inlines(m, node.children)
  const destination = linkDestination(m, node.href ?? '', node)
  const text = insideLink(m.x, () => inlines(m, node.children))
  const title = linkTitle(m, node, key)
  return title === undefined ? `[${text}](${destination})` : `[${text}](${destination} "${escapeTitle(title)}")`
}

function image(m: MarkdownState, node: ImageNode): string {
  const key = node.key
  const alt = escapeText(node.alt ?? '', true)
  if (key !== undefined && isUnresolved(node)) return `![${alt}\\]${escapeText(referenceLabel(node, key))}`
  const src = destinationText(allowedDestination(m.x, stripBidi(clean(node.src ?? '')), node))
  const title = linkTitle(m, node, key)
  return title === undefined ? `![${alt}](${src})` : `![${alt}](${src} "${escapeTitle(title)}")`
}

function autolink(m: MarkdownState, node: Node & { type: 'autolink', href: string, text?: string }): string {
  const label = clean(node.text ?? node.href)
  if (m.x.linkDepth > 0) return escapeText(label)
  const href = allowedDestination(m.x, stripBidi(clean(node.href)), node)
  const title = node.attrs?.keyValues?.find(([name]) => name === 'title')?.[1]
  if (title !== undefined) return `[${escapeText(label)}](${destinationText(href)} "${escapeTitle(title)}")`
  if (href === label && /^[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s\\]+$/u.test(label)) return `<${label}>`
  if (href === `mailto:${label}` && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u.test(label)) return `<${label}>`
  return `[${escapeText(label)}](${destinationText(href)})`
}

function autolinksOf(m: MarkdownState, node: Inline): ReadonlySet<number> | undefined {
  return m.x.linkDepth > 0 ? undefined : m.autolinks?.get(node)
}

/** C2-H-126: a mention or a tag is a link where `social` gives a URL for it, as in the HTML render. */
function social(m: MarkdownState, node: MentionNode | TagNode, name: string, label: string): string {
  const url = m.x.linkDepth > 0 || !m.x.linksAllowed ? null : socialUrl(m.x.social, node.type, name)
  if (url === null) return escapeText(label, false, m.underscorePairs?.get(node), autolinksOf(m, node))
  return `[${escapeText(label, true)}](${linkDestination(m, url, node)})`
}

function inline(m: MarkdownState, node: Inline): string {
  return dispatch(INLINES, node, m) ?? ''
}

const INLINES: NodeHandlers<string, MarkdownState> = {
  text: (node, m) => escapeText(node.value, m.x.linkDepth > 0, m.underscorePairs?.get(node), autolinksOf(m, node)),
  emphasis: (node, m) => delimitedNode(m, node, '*', 'em'),
  strong: (node, m) => delimitedNode(m, node, '**', 'strong'),
  strike: (node, m) => delimitedNode(m, node, '~~', 'del'),
  underline: (node, m) => element(m, 'u', node),
  subscript: (node, m) => element(m, 'sub', node),
  superscript: (node, m) => element(m, 'sup', node),
  highlight: (node, m) => element(m, 'mark', node),
  insert: (node, m) => element(m, 'ins', node),
  delete: (node, m) => deletion(m, node),
  small_caps: (node, m) => element(m, 'span', node, ['smallcaps']),
  span: (node, m) => {
    const abbr = node.attrs?.keyValues?.find(([key]) => key === 'abbr')?.[1]
    if (abbr === undefined) return inlines(m, node.children)
    m.abbrDepth++
    let inner: string
    try {
      inner = inlines(m, node.children)
    } finally {
      m.abbrDepth--
    }
    if (abbr === '' || !drawDerived(m.x, node, abbr)) return inner
    return `<abbr title="${escapeAttribute(abbr)}">${inner}</abbr>`
  },
  code: (node, _m) => codeSpan(node.value),
  literal_inline: (node, m) => escapeText(node.value, false, m.underscorePairs?.get(node), autolinksOf(m, node)),
  math: (node, _m) => {
    const value = escapeHtml(node.value)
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
    return `[${escapeText(text)}](#${slug})`
  },
  footnote_ref: (node, m) => {
    const key = escapeHtml(node.key)
    if (noteNumber(m.x, node) === undefined && !m.footnotes.has(node.key)) return `\\[^${key.replaceAll('\\', '\\\\')}\\]`
    return `[^${key}]`
  },
  inline_footnote: (node, m) => {
    const written = m.inlineNotes.get(node)
    if (written !== undefined) return `[^${written.key}]`
    while (m.reservedFootnoteKeys.has(String(m.nextInlineNote))) m.nextInlineNote++
    const key = String(m.nextInlineNote++)
    m.reservedFootnoteKeys.add(key)
    const depth = m.x.linkDepth
    m.x.linkDepth = 0
    try {
      const definition = withMarker(`[^${key}]: `, `${paragraphText(inlines(m, node.children))}\n\n`, 4)
      m.inlineNotes.set(node, { key, definition })
      return `[^${key}]`
    } finally {
      m.x.linkDepth = depth
    }
  },
  abbreviation: (node, m) => {
    const term = escapeHtml(node.key)
    const expansion = node.expansion ?? m.x.resolution.expansionOf.get(node)
    if (m.abbrDepth > 0 || expansion === undefined || !drawDerived(m.x, node, expansion)) return term
    return `<abbr title="${escapeAttribute(expansion)}">${term}</abbr>`
  },
  ruby: (node, m) => {
    return `<ruby${htmlAttributes(node.attrs)}>${node.pairs.map((pair) =>
      `${inlines(m, pair.base)}<rp>(</rp><rt>${inlines(m, pair.annotation)}</rt><rp>)</rp>`).join('')}</ruby>`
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
  inline_extension: (node, m) => inlines(m, node.name.includes('.') && node.fallback !== undefined ? node.fallback : node.children),
  critic_comment: (node, _m) => `<span class="critic-comment">${escapeText(node.value)}</span>`,
  caption_number: (node, _m) => node.n === undefined ? '#' : String(node.n),
  citation_group: (node, m) => escapeText(node.raw, false, m.underscorePairs?.get(node), autolinksOf(m, node)),
  smart_punctuation: (node, m) => escapeText(smartText(m.x, node)),
  non_breaking_space: (_node, _m) => ' ',
  soft_break: (_node, m) => m.singleLine > 0 ? ' ' : '\n',
  hard_break: (_node, m) => m.singleLine > 0 ? '<br>' : '\\\n',
  comment: (_node, _m) => '',
}

/**
 * Keeps a paragraph line from reading as a block of its own: a list marker, a quote, a heading, a thematic break, a
 * setext underline, a footnote definition, or code by its indentation. Spaces and tabs at the edges of a line are
 * layout and go.
 */
function protectLine(line: string, first: boolean): string {
  let text = line.replace(/^[ \t]+/u, '')
  text = trimSpaceTabEnd(text)
  // A hard break keeps its backslash as the last character of the line, with no space before it.
  let backslashes = 0
  while (text[text.length - 1 - backslashes] === '\\') backslashes++
  if (backslashes % 2 === 1) text = `${trimSpaceTabEnd(text.slice(0, -1))}\\`
  if (text === '') return text
  text = text
    .replace(/^\|/u, '\\|')
    .replace(first ? /^([-+])(?=[ \t]|$)/u : /^([-+])(?=[ \t]+\S)/u, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/u, '$1\\$2')
    .replace(/^>/u, '\\>')
    .replace(/^(#{1,6})(?=[ \t]|$)/u, '\\$1')
    .replace(/^(\[\^(?:[^\]\\]|\\.)+\]):/u, '$1\\:')
  if (/^([-_*])(?:[ \t]*\1){2,}[ \t]*$/u.test(text)) text = `\\${text}`
  else if (!first && /^(?:=+|-+)[ \t]*$/u.test(text)) text = `\\${text}`
  return text
}

/** A GFM table delimiter row: one cell makes a table of any line above it, more cells need a pipe in that line. */
function isDelimiterRow(line: string, above: string): boolean {
  if (!/^[ \t|:-]+$/u.test(line)) return false
  const cells = line.trim().replace(/^\||\|$/gu, '').split('|')
  return (cells.length === 1 || above.includes('|')) && cells.every(cell => /^:?-+:?$/u.test(cell.trim()))
}

function protectLines(text: string): string[] {
  const lines = text.split('\n')
  return lines.map((line, at) => {
    const written = protectLine(line, at === 0)
    if (at === 0 || written.startsWith('\\') || !isDelimiterRow(line, lines[at - 1]!)) return written
    return written.includes('|') ? written.replace('|', '\\|') : `\\${written}`
  })
}

/** A blank line in escaped raw HTML starts a new paragraph, so each part is protected on its own. */
function rawParagraphs(text: string): string {
  return text.split(/(\n(?:[ \t]*\n)+)/u).map(part => protectLines(part).join('\n')).join('')
}

function paragraphText(text: string): string {
  const content = text.endsWith('\n') ? text.replace(/\n+$/u, '') : text
  return protectLines(content).filter((line, at, lines) =>
    line !== '' || at === 0 || at === lines.length - 1).join('\n')
}

/** The Markdown written so far for a run of blocks, and the marker of the list it ends with. */
interface BlockRun {
  m: MarkdownState
  out: string
  previous: string | undefined
}

/** The blocks of a container. */
function blocks(m: MarkdownState, list: readonly Node[]): string {
  const run: BlockRun = { m, out: '', previous: undefined }
  writeBlocks(run, list)
  return run.out
}

/**
 * Two lists in a row keep apart only where their markers differ, so the second of two lists with the same bullet or
 * delimiter takes the other one. A flattened container writes its blocks into the same run, so a list after it
 * compares with the last block it wrote.
 */
function writeBlocks(run: BlockRun, list: readonly Node[]): void {
  nested(run.m.x, () => {
    for (const node of list) writeBlock(run, node)
  })
}

function writeBlock(run: BlockRun, node: Node): void {
  const flat = FLATTENED[node.type] as ((node: Node, run: BlockRun) => void) | undefined
  if (flat !== undefined) {
    writeFlat(run, node, flat)
  } else if (node.type === 'list') {
    const mark = listMark(node)
    const used = run.previous === mark ? alternateMark(mark) : mark
    run.out += block(run.m, node, used)
    run.previous = used
  } else {
    writeText(run, block(run.m, node))
  }
}

/** A flattened container keeps its sibling run, with optional source comments around that run. */
function writeFlat(run: BlockRun, node: Node, flat: (node: Node, run: BlockRun) => void): void {
  const markers = carrierMarkers(run.m, node)
  const protectedAdmonition = markers !== undefined && node.type === 'admonition'
  if (markers === undefined || node.type !== 'admonition') attributesLoss(run.m, node)
  if (markers !== undefined) run.out += markers.head
  if (markers !== undefined) run.m.carrierDepth++
  if (protectedAdmonition) run.m.admonitionDepth++
  try { flat(node, run) } finally {
    if (markers !== undefined) run.m.carrierDepth--
    if (protectedAdmonition) run.m.admonitionDepth--
  }
  if (markers !== undefined) {
    run.out += markers.tail
    run.previous = undefined
  }
}

function writeText(run: BlockRun, written: string): void {
  if (written === '') return
  run.out += written
  run.previous = undefined
}

function listMark(node: ListNode): string {
  if (node.marker.kind === 'ordered') return node.marker.delimiter === ')' ? ')' : '.'
  return node.marker.char === '*' ? '*' : String(node.marker.char) === '+' ? '+' : '-'
}

function alternateMark(mark: string): string {
  return mark === '.' ? ')' : mark === ')' ? '.' : mark === '-' ? '*' : '-'
}

const ATTRIBUTE_BLOCKS: ReadonlySet<string> = new Set([
  'heading', 'paragraph', 'code_block', 'block_quote', 'list', 'table', 'thematic_break', 'admonition', 'directive', 'line_block',
  'definition_list', 'figure_group',
])

function attributesLoss(m: MarkdownState, node: Node): void {
  if (ATTRIBUTE_BLOCKS.has(node.type) && hasAttributes(node.attrs)) {
    loss(m.x, node, 'markdown-attributes-dropped', 'Dropped block attributes in Markdown')
  }
}

function block(m: MarkdownState, node: Node, mark?: string): string {
  if (m.roundtrip && node.type === 'figure_group') {
    attributesLoss(m, node)
    return carriedFigure(m, node)
  }
  if (m.roundtrip && node.type === 'line_block') {
    attributesLoss(m, node)
    return carriedLineBlock(m, node)
  }
  if (node.type === 'list' && mark !== undefined) {
    attributesLoss(m, node)
    return list(m, node, mark)
  }
  if (FLATTENED[node.type] !== undefined) return flattened(m, node)
  attributesLoss(m, node)
  return dispatch(BLOCKS, node, m) ?? ''
}

/** A flattened container written on its own, outside a run of its siblings. */
function flattened(m: MarkdownState, node: Node): string {
  const run: BlockRun = { m, out: '', previous: undefined }
  writeBlock(run, node)
  return run.out
}

/** The canonical writer supplies source fences, so the carrier follows every container spelling. */
function carriesSourceFence(node: Node): node is Extract<Block, { children: Block[] }> {
  if (node.type === 'div') return listTableDivAsTable(node) === undefined
  return node.type === 'admonition' || node.type === 'directive' || node.type === 'line_block' || node.type === 'figure_group'
}

/** Escapes the only sequence that could close a carrier comment early. */
function carrierComment(line: string): string {
  const escaped = line.replace(/--(\\*)>/gu, (_match, slashes: string) => `--${slashes}\\>`)
  return `<!-- carve: ${escaped} -->\n`
}

function carrierMarkers(m: MarkdownState, node: Node): { head: string, tail: string } | undefined {
  if (!m.roundtrip || !carriesSourceFence(node)) return undefined
  // The GFM importer pairs admonitions only; an inner unsupported pair would invalidate its outer pair.
  if (m.admonitionDepth > 0 && node.type !== 'admonition') return undefined
  const bodyless = { ...node, children: [] }
  let source: string
  try { source = write({ type: 'document', astVersion: '2.0', children: [bodyless] }) } catch { return undefined }
  const lines = source.trimEnd().split('\n')
  const open = lines.findIndex((line) => /^:{3,}(?: |$)/u.test(line))
  let close = -1
  for (let at = open + 1; at < lines.length; at++) if (/^:{3,}$/u.test(lines[at]!)) close = at
  if (open < 0 || close <= open) return undefined
  const width = ':'.repeat(3 + m.carrierDepth)
  const widen = (line: string): string => line.replace(/^:{3,}/u, width)
  return {
    head: lines.slice(0, open).map(carrierComment).join('') + carrierComment(widen(lines[open]!)),
    tail: carrierComment(widen(lines[close]!)) + lines.slice(close + 1).filter(Boolean).map(carrierComment).join(''),
  }
}

/** A figure group is written as panels, but its source fence still brackets those panels. */
function carriedFigure(m: MarkdownState, node: Node & { type: 'figure_group' }): string {
  const markers = carrierMarkers(m, node)
  if (markers === undefined) {
    if (m.admonitionDepth > 0) loss(m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
    return dispatch(BLOCKS, node, m) ?? ''
  }
  m.carrierDepth++
  let body = ''
  try { for (const child of node.children) body += panel(m, child) } finally { m.carrierDepth-- }
  if (node.caption !== undefined) loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
  const caption = node.caption === undefined ? '' : strongLine(captionText(m, node.caption))
  return `${markers.head}${body}${markers.tail}${caption}`
}

/** A line block is not flattened by the writer, but its Markdown lines still lose the container. */
function carriedLineBlock(m: MarkdownState, node: Node & { type: 'line_block' }): string {
  const body = dispatch(BLOCKS, node, m) ?? ''
  const markers = carrierMarkers(m, node)
  if (markers === undefined && m.admonitionDepth > 0) {
    loss(m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
  }
  return markers === undefined ? body : `${markers.head}${body}${markers.tail}`
}

/** The containers Markdown has no form for: their title lines and blocks join the blocks around them. */
const FLATTENED: NodeHandlers<void, BlockRun> = {
  section: (node, run) => writeBlocks(run, node.children),
  admonition: (node, run) => titled(run, node.title, node.groupLabel, node.children),
  directive: (node, run) => titled(run, node.title, node.groupLabel, node.children),
  div: (node, run) => {
    const converted = listTableDivAsTable(node)
    if (converted !== undefined) {
      writeText(run, `${node.groupLabel === undefined ? '' : strongLine(escapeText(node.groupLabel))}${table(run.m, converted)}`)
      return
    }
    loss(run.m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
    titled(run, node.title, node.groupLabel, node.children)
  },
  definition_list: (node, run) => {
    for (const child of node.children) {
      if (child.type === 'definition_term') writeText(run, strongLine(inlines(run.m, child.children)))
      else if (child.type === 'definition_description') writeBlocks(run, child.children)
    }
  },
  include: (node, run) => {
    if (node.children !== undefined) writeBlocks(run, node.children)
    else writeText(run, captioned(run.m, node, `${paragraphText(escapeText(unexpandedInclude(run.m.x, node)))}\n\n`, node.caption, '\n'))
  },
  block_extension: (node, run) => {
    const converted = listTableAsTable(node)
    if (converted === undefined) writeBlocks(run, node.fallback.length > 0 ? node.fallback : node.children)
    else {
      const label = typeof node.props?.['label'] === 'string' ? strongLine(escapeText(node.props['label'])) : ''
      writeText(run, `${label}${table(run.m, converted)}`)
    }
  },
}

function titled(run: BlockRun, title: readonly Inline[] | undefined, groupLabel: string | undefined, children: readonly Node[]): void {
  writeText(run, titleLines(run.m, title, groupLabel))
  writeBlocks(run, children)
}

const BLOCKS: NodeHandlers<string, MarkdownState> = {
  heading: (node, m) => heading(m, node),
  paragraph: (node, m) => {
    const text = paragraphText(inlines(m, node.children))
    // A paragraph that writes nothing, such as one holding only a comment, adds no blank lines.
    return text === '' && node.caption === undefined ? '' : captioned(m, node, `${text}\n\n`, node.caption, '\n')
  },
  // C2-A-222: a leaf extension with no handler is its label, as an inline extension is its content.
  leaf_extension: (node, m) => {
    const text = paragraphText(inlines(m, node.children))
    return text === '' ? '' : `${text}\n\n`
  },
  code_block: (node, m) => captioned(m, node, codeBlock(m, node), node.caption, '\n'),
  block_quote: (node, m) => captioned(m, node, quoted(m, () => quote(blocks(m, node.children))), node.caption, '\n\n'),
  list: (node, m) => list(m, node, listMark(node)),
  thematic_break: (_node, _m) => '---\n\n',
  table: (node, m) => table(m, node),
  line_block: (node, m) => {
    const lines = node.children.filter((line) => line.type === 'line').map((line) =>
      paragraphText(verseLine(m, line.children.at(-1)?.type === 'hard_break' ? line.children.slice(0, -1) : line.children)))
    return lines.length === 0 ? '' : `${lines.join('\\\n')}\n\n`
  },
  figure_group: (node, m) => {
    let out = ''
    for (const child of node.children) out += panel(m, child)
    if (node.caption !== undefined) {
      loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
      out += strongLine(captionText(m, node.caption))
    }
    return out
  },
  raw_block: (node, m) => {
    if (node.format !== 'html') {
      rawDropped(m.x, node, true)
      return ''
    }
    loss(m.x, node, 'raw-html-escaped', 'Escaped raw HTML in Markdown')
    const text = rawParagraphs(escapeRawHtml(node.value))
    return `${m.quoteDepth > 0 ? text.replace(/\n$/u, '') : trimEndLine(text)}\n\n`
  },
  abbreviation_def: (node, m) => profileAdmitsBlock(m.x, node.type)
    ? `*[${escapeHtml(node.key)}]: ${escapeHtml(node.expansion)}\n\n` : '',
  link_reference_definition: (node, m) => {
    if (!profileAdmitsBlock(m.x, node.type)) return ''
    if (m.referenced.has(node.key)) return ''
    const allowed = allowedDestination(m.x, stripBidi(clean(node.href)), node)
    const href = allowed === '' ? '<>' : destinationText(allowed)
    const title = node.tooltip === undefined ? '' : ` "${escapeTitle(node.tooltip)}"`
    return `[${node.key.replace(/[[\]\\]/gu, '\\$&')}]: ${href}${title}\n\n`
  },
}

/** `text` on a line of its own in bold, or nothing where it is empty. */
function strongLine(text: string): string {
  const run = trimLine(delimited(text.replace(/\n/gu, ' '), '**', 'strong'))
  return run === '' ? '' : `${run}\n\n`
}

function titleLines(m: MarkdownState, title: readonly Inline[] | undefined, groupLabel: string | undefined): string {
  let out = title === undefined ? '' : strongLine(singleLine(m, () => inlines(m, unwrapStrong(title))))
  if (groupLabel !== undefined && groupLabel !== '') out += strongLine(escapeText(groupLabel))
  return out
}

function captionText(m: MarkdownState, caption: CaptionNode): string {
  return singleLine(m, () => trimLine(caption.children.map((child) =>
    child.type === 'paragraph' ? inlines(m, child.children) : trimLine(blocks(m, [child]))).join(' ')))
}

/** A host with its caption after it, as a paragraph of its own; Markdown has no caption, so this is reported. */
function captioned(m: MarkdownState, host: Node, written: string, caption: CaptionNode | undefined, separator: string): string {
  if (caption === undefined) return written
  loss(m.x, host, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
  // CARVE-P11-025: the flattened caption starts a line, so it is protected like a paragraph line.
  return `${trimEndLine(written)}${separator}${protectLine(captionText(m, caption), true)}\n\n`
}

/** A panel of a figure group: the host, then its caption emphasized, subordinate to the group's bold one. */
function panel(m: MarkdownState, node: Block): string {
  const caption = node.type === 'paragraph' || node.type === 'code_block' || node.type === 'block_quote' ? node.caption : undefined
  if (caption === undefined) return block(m, node)
  loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
  const text = trimLine(delimited(captionText(m, caption), '*', 'em'))
  return `${withoutCaption(node, () => block(m, node))}${text === '' ? '' : `${text}\n\n`}`
}

function heading(m: MarkdownState, node: HeadingNode): string {
  // Tree text can contain line breaks even though a Markdown heading occupies one line.
  let text = trimLine(singleLine(m, () => inlines(m, node.children)).replace(/[\r\n]+/gu, ' '))
  // A closing run of `#` would be read as the optional closing sequence.
  text = text.replace(/(^|[ \t])(#+)$/u, '$1\\$2')
  return `${'#'.repeat(Math.min(node.level, 6))}${text === '' ? '' : ` ${text}`}\n\n`
}

function fence(content: string, marker: string): string {
  let longest = 0
  for (const match of content.matchAll(marker === '`' ? /^ {0,3}(`+)/gmu : /^ {0,3}(~+)/gmu)) longest = Math.max(longest, match[1]!.length)
  return marker.repeat(Math.max(3, longest + 1))
}

/** The info string of a fence: the language, the title in quotes where there is a language, and the group label. */
function fenceInfo(m: MarkdownState, node: CodeBlockNode): string {
  const token = clean(node.syntax ?? '').split(/[ \t\n]/u)[0] ?? ''
  // An attribute line's title wins over the one in the fence header, as in HTML.
  const keyTitle = node.attrs?.keyValues?.find(([key]) => key === 'title')?.[1]
  const title = keyTitle ?? (node.title === undefined ? undefined : plainInlineText(m.x, node.title))
  let info = token
  if (title !== undefined && token !== '') info += ` "${escapeTitle(title)}"`
  else if (title !== undefined) loss(m.x, node, 'fence-title-dropped', 'Dropped a code fence title without a language in Markdown')
  const label = node.groupLabel ?? ''
  return label === '' ? info : `${info} [${clean(label).replace(/[[\]]/gu, '')}]`
}

function codeBlock(m: MarkdownState, node: CodeBlockNode): string {
  const content = clean(node.value)
  const info = fenceInfo(m, node)
  const delimiter = fence(content, info.includes('`') ? '~' : '`')
  const separator = delimiter.startsWith('~') && info.startsWith('~') ? ' ' : ''
  const body = content === '' || content.endsWith('\n') ? content : `${content}\n`
  return `${delimiter}${separator}${info}\n${body}${delimiter}\n\n`
}

function quote(inner: string): string {
  const lines = inner.replace(/\n+$/u, '').split('\n')
  return `${lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')}\n\n`
}

/** Puts `marker` before the first line and indents the others by `pad`; an empty line takes no indentation. */
function withMarker(marker: string, content: string, pad: number): string {
  const lines = content.replace(/\n+$/u, '').split('\n')
  const indent = ' '.repeat(pad)
  return `${lines.map((line, at) => (at === 0 ? trimEndLine(`${marker}${line}`) : line === '' ? '' : `${indent}${line}`)).join('\n')}\n`
}

function list(m: MarkdownState, node: ListNode, mark: string): string {
  const marker = node.marker
  const ordered = marker.kind === 'ordered'
  if (ordered && marker.style !== undefined && marker.style !== '1') {
    loss(m.x, node, 'list-style-dropped', `Dropped the ordered list style "${marker.style}" in Markdown`)
  }
  const tight = node.spacing === 'tight'
  const bullet = mark
  const delimiter = mark
  let counter = marker.start ?? 1
  let out = ''
  for (const [at, item] of node.children.entries()) {
    if (!tight && at > 0) out += '\n'
    let prefix: string
    if (ordered) prefix = `${counter++}${delimiter} `
    else prefix = `${bullet} `
    const pad = prefix.length
    if (item.task !== undefined) prefix += item.task.mark === 'x' || String(item.task.mark) === 'X' ? '[x] ' : '[ ] '
    out += withMarker(prefix, itemContent(m, item.children, tight), pad)
  }
  return `${out}\n`
}

const INTERRUPTERS = [/^>/u, /^#{1,6}(?:[ \t]|$)/u, /^(?:`{3,}|~{3,})/u, /^[-*+][ \t]+\S/u, /^1[.)][ \t]+\S/u, /^(?:\*[ \t]*){3,}$/u]
const DELIMITER_ROW = /^\|(?:[ \t]*:?-+:?[ \t]*\|)+$/u
const TABLE_MAY_FOLLOW: ReadonlySet<string> = new Set(['paragraph', 'heading', 'code_block', 'thematic_break'])

function lastLine(text: string): string {
  return text.split('\n').filter((line) => trimLine(line) !== '').at(-1) ?? ''
}

/** Whether a tight item may write `written` right under the block above, with no blank line that makes it loose. */
function separatorCanGo(written: string, above: string | undefined, aboveWritten: string): boolean {
  const [first = '', second = ''] = written.split('\n')
  if (first.startsWith('|')) return DELIMITER_ROW.test(second) && above !== undefined && TABLE_MAY_FOLLOW.has(above)
  if (above === 'code_block' || above === 'thematic_break' || above === 'heading') return true
  if (first.startsWith('>') && lastLine(aboveWritten).startsWith('>')) return false
  return INTERRUPTERS.some((opener) => opener.test(first))
}

/** The blocks of an item; a tight item drops the blank line between two blocks wherever the second interrupts. */
function itemContent(m: MarkdownState, children: readonly Block[], tight: boolean): string {
  let out = ''
  let above: string | undefined
  let aboveWritten = ''
  const run: BlockRun = { m, out: '', previous: undefined }
  for (const child of children) {
    run.out = ''
    writeBlock(run, child)
    let written = run.out
    if (written === '') continue
    if (tight && child.type === 'thematic_break' && (above === 'paragraph' || above === 'block_quote')) written = '***\n\n'
    if ((tight || above === 'list') && out.endsWith('\n\n') && separatorCanGo(written, above, aboveWritten)) {
      out = out.slice(0, -1)
    }
    out += written
    above = child.type
    aboveWritten = written
  }
  return out
}

function cellText(m: MarkdownState, cell: TableCellNode): string {
  const text = singleLine(m, () => cell.children.map((child) =>
    child.type === 'cell_paragraph' ? inlines(m, child.children) : cellBlockText(m, child)).join(' '))
  return escapePipes(trimLine(text.replace(/[\r\n]/gu, ' ')))
}

function cellBlockText(m: MarkdownState, child: Block): string {
  if (child.type === 'code_block') {
    const content = child.value.replace(/\r\n|\r|\n/gu, ' ')
    return trimLine(/[\\`*~\[\]_<&]/u.test(content) ? escapeText(content) : clean(content))
  }
  return trimLine(blocks(m, [child])).replace(/\n+/gu, ' ')
}

/** GFM splits a row on every `|` that no backslash escapes, code spans included. */
function escapePipes(cell: string): string {
  let out = ''
  for (let at = 0; at < cell.length; at++) {
    const ch = cell[at]!
    out += ch === '|' ? '\\|' : ch
  }
  return out
}

function tableCells(m: MarkdownState, row: TableRowNode, isHeader: boolean): string[] {
  return row.children.map((cell) => {
    const source = cell.span === undefined ? undefined : listTableSpanSource(cell)
    if (source !== undefined || (cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1) {
      loss(m.x, source ?? cell, 'table-span-flattened', 'Flattened a spanned table cell while rendering markdown')
    }
    if (!isHeader && cell.header) loss(m.x, cell, 'table-header-cell-demoted', 'Wrote a header cell as an ordinary cell in Markdown')
    return cell.span === undefined ? cellText(m, cell) : ''
  })
}

/** The rows of a table in order, each with whether it is all header cells. */
function rowsOf(node: TableNode): { row: TableRowNode, isHeader: boolean }[] {
  const found: { row: TableRowNode, isHeader: boolean }[] = []
  for (const section of node.children) {
    if (section.type === 'comment') continue
    for (const row of section.children) {
      if (row.type === 'comment') continue
      found.push({ row, isHeader: row.children.length > 0 && row.children.every((cell) => cell.header || cell.span !== undefined) })
    }
  }
  return found
}

/** The header row, the first row when it is all header cells, and the other rows. */
function tableRows(m: MarkdownState, node: TableNode): { header: string[] | undefined, rows: string[][] } {
  let header: string[] | undefined
  const rows: string[][] = []
  for (const { row, isHeader } of rowsOf(node)) {
    if (isHeader && (header !== undefined || rows.length > 0)) {
      loss(m.x, row, 'table-header-row-demoted', 'Wrote a header row as an ordinary row in Markdown')
    }
    const cells = tableCells(m, row, isHeader)
    if (isHeader && header === undefined && rows.length === 0) header = cells
    else rows.push(cells)
  }
  return { header, rows }
}

/** A table without a header row: each column takes the alignment of its first cell that has one, as 0.1 wrote it. */
function bodyAligns(node: TableNode): (string | undefined)[] {
  const aligns: (string | undefined)[] = []
  for (const { row } of rowsOf(node)) row.children.forEach((cell, at) => { aligns[at] ??= cell.align })
  return aligns
}

const ALIGN_ROW: Readonly<Record<string, string>> = { left: ':---', center: ':---:', right: '---:' }

function table(m: MarkdownState, node: TableNode): string {
  const { header, rows } = tableRows(m, node)
  const width = maxOf(rows.map((row) => row.length), Math.max(node.columns.length, header?.length ?? 0))
  const pad = (cells: string[]): string[] => [...cells, ...Array.from({ length: width - cells.length }, () => '')]
  const line = (cells: string[]): string => `| ${pad(cells).join(' | ')} |`
  const fallback = header === undefined ? bodyAligns(node) : []
  const align = (at: number): string => {
    const column = node.columns[at]
    return ALIGN_ROW[column?.resolvedAlign ?? column?.align ?? fallback[at] ?? ''] ?? '---'
  }
  let out = `${line(header ?? [])}\n| ${Array.from({ length: width }, (_, at) => align(at)).join(' | ')} |\n`
  for (const row of rows) out += `${line(row)}\n`
  return captioned(m, node, `${out}\n`, node.caption, '\n\n')
}

/** Runs `write` with the caption of `node` taken off; the node belongs to the export's own copy of the tree. */
function withoutCaption<T>(node: Block & { caption?: CaptionNode }, write: () => T): T {
  const caption = node.caption
  delete node.caption
  try {
    return write()
  } finally {
    if (caption !== undefined) node.caption = caption
  }
}

/** Bold in a bold title line would close the run early. */
function unwrapStrong(nodes: readonly Inline[]): Inline[] {
  return nodes.flatMap((node): Inline[] => {
    if (node.type === 'strong' && !hasAttributes(node.attrs)) return unwrapStrong(node.children)
    // Its text goes to the footnote section, outside the strong line; footnoteSection looks the node up by identity.
    if (node.type === 'inline_footnote') return [node]
    if ('children' in node && Array.isArray(node.children)) {
      return [{ ...node, children: unwrapStrong(node.children as Inline[]) } as Inline]
    }
    return [node]
  })
}

function footnoteSection(m: MarkdownState): string {
  const definitions = new Map<Node, string>()
  for (const child of footnoteDefinitions(m.x)) {
    const depth = m.x.linkDepth
    m.x.linkDepth = 0
    try {
      definitions.set(child, withMarker(`[^${escapeHtml(child.key)}]: `, blocks(m, child.children), 4))
    } finally {
      m.x.linkDepth = depth
    }
  }
  if (definitions.size === 0 && m.inlineNotes.size === 0) return ''
  let out = ''
  const pending: Node[] = [m.x.document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    out += definitions.get(node) ?? (node.type === 'inline_footnote' ? m.inlineNotes.get(node)?.definition ?? '' : '')
    const children: Node[] = []
    forEachSlot(node, (slot) => { for (const child of slot) children.push(child) }, SOURCE_ORDER)
    for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!)
  }
  return out
}

function frontmatter(x: Exporter): string {
  if (!profileAdmitsBlock(x, 'frontmatter')) return ''
  const node = x.document.children.find((child) => child.type === 'frontmatter')
  if (node === undefined) return ''
  const value = node.value.endsWith('\n') ? node.value.slice(0, -1) : node.value
  return `---${node.format === 'yaml' ? '' : node.format}\n${value}\n---\n\n`
}

const SLUG_CONTAINERS: ReadonlySet<string> = new Set([
  'section', 'include', 'block_quote', 'div', 'admonition', 'directive', 'list', 'list_item', 'footnote',
  'figure_group',
])

/** The text GFM slugs: `<br>` adds none, a no-break space and an emoji shortcode are dropped, as 0.1 slugged them. */
const GFM_HEADING_TEXT: NodeHandlers<string, Exporter> = {
  hard_break: () => '', non_breaking_space: () => '\u00a0', symbol: () => '',
}

/** GFM's slug of the text of a heading: lower case, punctuation dropped, spaces as hyphens. */
function gfmSlug(x: Exporter, heading: HeadingNode, cache: Map<string, string>): string {
  const text = heading.children.length === 1 && heading.children[0]?.type === 'text'
    ? heading.children[0].value : plainInlineText(x, heading.children, GFM_HEADING_TEXT)
  const known = cache.get(text)
  if (known !== undefined) return known
  const slug = text.normalize('NFC').replace(/^[ \t\n]+|[ \t\n]+$/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /gu, '-')
  cache.set(text, slug)
  return slug
}

/** The GFM slug of each heading with an id, in document order, with GFM's numbering of repeats. */
function recordHeadingSlug(x: Exporter, heading: HeadingNode, slugs: Map<string, string>, counts: Map<string, number>,
  cache: Map<string, string>): void {
  const id = heading.attrs?.id ?? heading.generatedId
  const base = gfmSlug(x, heading, cache)
  const seen = counts.get(base) ?? 0
  counts.set(base, seen + 1)
  if (id !== undefined && !slugs.has(id)) slugs.set(id, seen === 0 ? base : `${base}-${seen}`)
}

/** Number only headings whose containing block contributes to the rendered Markdown document. */
function headingSlugs(x: Exporter, document: DocumentNode): Map<string, string> {
  const slugs = new Map<string, string>()
  const counts = new Map<string, number>()
  const cache = new Map<string, string>()
  const usedFootnotes = new Set(x.resolution.notes.map((note) => note.definition))
  const visit = (children: readonly Node[]): void => {
    for (const child of children) {
      if (child.type === 'heading') {
        recordHeadingSlug(x, child, slugs, counts, cache)
      } else if (SLUG_CONTAINERS.has(child.type) && (child.type !== 'footnote' || usedFootnotes.has(child)) &&
        'children' in child && Array.isArray(child.children)) {
        visit(child.children as Node[])
      }
    }
  }
  visit(document.children)
  return slugs
}

function collectKeys(document: DocumentNode): {
  footnotes: Set<string>, reservedFootnoteKeys: Set<string>, referenced: Set<string>, autolinkCandidates: boolean
} {
  const footnotes = new Set<string>()
  const reservedFootnoteKeys = new Set<string>()
  const referenced = new Set<string>()
  let autolinkCandidates = false
  eachNode(document, (node) => {
    if (node.type === 'footnote') {
      footnotes.add(node.key)
      reservedFootnoteKeys.add(node.key)
    } else if (node.type === 'footnote_ref') reservedFootnoteKeys.add(node.key)
    else if ((node.type === 'link' || node.type === 'image') && node.key !== undefined && !isUnresolved(node)) referenced.add(node.key)
    else if (!autolinkCandidates) autolinkCandidates = mayAutolink(node as Inline)
  })
  return { footnotes, reservedFootnoteKeys, referenced, autolinkCandidates }
}

/** Whether a node's text could take part in a bare autolink; an inline extension's fallback is no child of the walk. */
function mayAutolink(node: Inline): boolean {
  if (node.type === 'text' || node.type === 'literal_inline') return isCandidate(node.value)
  if (node.type === 'inline_extension') return true
  const value = inlineLiteral(node)
  return value !== undefined && isCandidate(value)
}

/** The Markdown of a resolved tree. */
export function exportMarkdown(x: Exporter, roundtrip = false): string {
  const keys = collectKeys(x.document)
  const m: MarkdownState = {
    x, slugs: headingSlugs(x, x.document), abbrDepth: 0, inlineLevel: 0, open: [], htmlBoundary: false,
    combinedStrong: false, singleLine: 0, quoteDepth: 0, roundtrip, carrierDepth: 0, admonitionDepth: 0,
    underscorePairs: undefined, autolinks: undefined, autolinkLine: false, verse: false,
    inlineNotes: new Map(), nextInlineNote: 1, ...keys,
  }
  const written = `${blocks(m, x.document.children)}${footnoteSection(m)}`
  const body = trimEndLine(written.replace(/^\n+/u, ''))
  const head = frontmatter(x)
  if (body === '') return head === '' ? '' : `${head.trimEnd()}\n`
  return stripBidi(`${head}${body}\n`)
}
