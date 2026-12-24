// The inline nodes as Carve source (C2-W-069 to C2-W-080, C2-W-116). A line break of the
// content is a line feed in the string; the block that holds the content places the lines.
import {
  BRACKET_CLOSE, BRACKET_OPEN, CELL_PIPE, DESTINATION_ESCAPES, DESTINATION_SPECIAL, ESCAPED_PIPE, ESCAPE_CODE, ESCAPE_MARK,
  LABEL_MARK, RESERVED_LABEL, TAIL_CLOSE, TAIL_OPEN,
} from './write-tables.ts'
import { caretStaysBare, startsWithCaret } from './write-pending-note.ts'
import { inlineContent } from './ast-blocks.ts'
import { treesEqual } from './ast-json.ts'
import {
  type ImageNode, type Inline,
  type LinkNode,
  type Node,
  type ParagraphNode,
  type TextNode,
  writtenInlines
} from './ast.ts'
import { escaped as isEscapedAt } from './pair-marks.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { quoted } from './write-attributes.ts'
import { parseChunk } from './write-check.ts'
import { IN_BRACKET, IN_CELL, IN_NOTE, TICKED_CELL, writeEnclosed } from './write-inline.ts'
import { setEscapes, spelledLink } from './write-link-spellings.ts'
import { lose, recordedRaw, type ReadbackWriter, type Writer } from './write-state.ts'


/** C2-I-013: a destination reads only the escaped parenthesis and the escaped backslash; C2-W-098: in a cell a pipe too. */
export function destination(value: string, pipes: boolean): string {
  return DESTINATION_SPECIAL.test(value) || (pipes && value.includes(CELL_PIPE)) ? escapedDestination(value, pipes) : value
}

export function escapedDestination(value: string, pipes: boolean): string {
  const unmatched = new Set<number>()
  const open: number[] = []
  for (let at = 0; at < value.length; at++) {
    if (value[at] === TAIL_OPEN) open.push(at)
    else if (value[at] === TAIL_CLOSE && open.pop() === undefined) unmatched.add(at)
  }
  for (const at of open) unmatched.add(at)
  let out = ''
  for (let at = 0; at < value.length; at++) {
    const char = value[at]!
    const next = at + 1 < value.length ? value[at + 1]! : TAIL_CLOSE
    const escapesNext = char === ESCAPE_MARK && (DESTINATION_ESCAPES.includes(next) || (pipes && next === CELL_PIPE))
    if (unmatched.has(at) || escapesNext || (pipes && char === CELL_PIPE)) out += '\\'
    out += char
  }
  return out
}

/** C2-W-075: the label of a reference, from the tree. */
export function referenceLabel(node: LinkNode | ImageNode, key: string, pipes: boolean): string {
  if (node.refForm === 'collapsed') return '[]'
  if (node.refForm === 'shortcut') return ''
  const label = pipes ? escapePipes(key) : key
  // C2-I-078: a label that starts with a caret or an at-sign is no reference label; the space folds away.
  return RESERVED_LABEL.test(key) ? `[ ${labelText(label)}]` : `[${labelText(label)}]`
}

/** C2-W-098: in a table cell every pipe is written with a backslash (C2-B-169). */
export function escapePipes(value: string): string {
  return value.includes(CELL_PIPE) ? value.replaceAll(CELL_PIPE, ESCAPED_PIPE) : value
}

/** C2-I-076, C2-I-079: a backslash at the end of a label would take its closing bracket; a space behind it folds away. */
export function labelText(key: string): string {
  return isEscapedAt(key, key.length) ? `${key} ` : key
}

/** C2-W-073, C2-W-074: the link tail, or the label of a reference. */
export function target(node: LinkNode | ImageNode, href: string | undefined, pipes = false, ticks = false): string {
  const key = node.key
  if (key !== undefined) return referenceLabel(node, key, pipes)
  const tooltip = node.tooltip
  // C2-I-069: a link tail occupies one line. Keep the link when only its title cannot be spelled.
  const title = tooltip === undefined ? '' : ` ${quoted(tooltip.replace(/\r\n?|\n/gu, ' '), pipes, ticks)}`
  return `${TAIL_OPEN}${destination(href ?? '', pipes)}${title}${TAIL_CLOSE}`
}

/** C2-W-075, C2-W-084: the verbatim text of a reference, where the sidecar holds it and the reparse did not refuse it. */
export function rawReference(w: ReadbackWriter & Pick<Writer, 'forms'>,
  node: LinkNode | ImageNode, flags: number): string | null {
  if (node.key === undefined || (w.forms.get(node) ?? 0) > 0) return null
  const raw = recordedRaw(w, node)
  if (raw === undefined) return null
  if (!raw.includes('\n')) return raw
  // C2-W-016, C2-L-049: the pieces join with a line feed, so a CR before one is a lone CR, which has no spelling there.
  if (/\r[ \t]*\n/u.test(raw)) return null
  // C2-W-067: a break inside a label of a cell is not kept; the label folds it to a space (C2-I-079).
  if ((flags & IN_CELL) !== 0) return raw.replaceAll(/[ \t]*\n[ \t]*/g, ' ')
  return trimLineEnds(raw)
}

/** C2-W-022: no space or tab stands at the end of a line, except a space that an odd run of backslashes escapes (C2-I-002). */
export function trimLineEnds(raw: string): string {
  let out = ''
  let from = 0
  for (let end = raw.indexOf('\n'); end >= 0; end = raw.indexOf('\n', end + 1)) {
    let cut = end
    while (cut > from && (raw[cut - 1] === ' ' || raw[cut - 1] === '\t')) cut--
    let slashes = 0
    while (cut - slashes > from && raw[cut - 1 - slashes] === ESCAPE_MARK) slashes++
    if (slashes % 2 === 1 && raw[cut] === ' ') cut++
    out += `${raw.slice(from, cut)}\n`
    from = end + 1
  }
  return out + raw.slice(from)
}

/** C2-W-125 case five: an unescaped leading caret of link or span text reads as a footnote reference instead. */
export function escapeLeadingCaret(w: Pick<Writer, 'escapes' | 'linkSpellings'>, children: readonly Inline[], flags: number): void {
  const first = children[0]
  if ((flags & IN_NOTE) !== 0) return
  if (first?.type === 'text' && first.value.startsWith(LABEL_MARK)) {
    const escapes = w.escapes.get(first) ?? []
    if (escapes[0] !== 0) setEscapes(w, first, [0, ...escapes])
  }
}

/** Link or span text that starts with a text caret, which can read as a footnote reference bare (C2-W-125, case five). */
export function leadingCaret(node: Node): boolean {
  if (node.type !== 'link' && node.type !== 'span') return false
  const first = node.children[0]
  return first?.type === 'text' && first.value.startsWith(LABEL_MARK)
}

/** C2-I-079: a collapsed or shortcut reference whose key, its content, starts with a caret. */
export function keyIsContent(node: LinkNode): boolean {
  return (node.refForm === 'collapsed' || node.refForm === 'shortcut') && node.key?.startsWith(LABEL_MARK) === true
}

export type BracketPlace = { node: TextNode, at: number }

/**
 * The open brackets of a link's text, bottom first, and its lone closers. The brackets of a nested link stand as
 * counts, a run of them as one number, so that a scan of a deep nest of links takes one step per run, not per bracket.
 */
export interface BracketScan { open: (BracketPlace | number)[], size: number, lone: BracketPlace[], loneCount: number }

export function popBrackets(scan: BracketScan, count: number): void {
  let left = Math.min(count, scan.size)
  scan.size -= left
  while (left > 0) {
    const top = scan.open[scan.open.length - 1]!
    if (typeof top !== 'number' || top <= left) {
      scan.open.pop()
      left -= typeof top === 'number' ? top : 1
    } else {
      scan.open[scan.open.length - 1] = top - left
      left = 0
    }
  }
}

export function textBracketPlaces(node: TextNode, scan: BracketScan): void {
  for (let at = 0; at < node.value.length; at++) {
    if (node.value[at] === BRACKET_OPEN) {
      scan.open.push({ node, at })
      scan.size++
    } else if (node.value[at] === BRACKET_CLOSE) {
      if (scan.size > 0) popBrackets(scan, 1)
      else {
        scan.lone.push({ node, at })
        scan.loneCount++
      }
    }
  }
}

/** The brackets of a link's text that have no partner there: closers first, then openers (C2-W-125 case five). */
export interface BracketCounts { closers: number, openers: number }
export const linkBrackets = new WeakMap<Writer, Map<LinkNode, BracketCounts>>()
export const linkEscapePositions = new WeakMap<Writer, Map<LinkNode, Map<TextNode, number[]>>>()

/**
 * A bracket paired inside a nested link stays paired in every link around it, and the nested link escapes its own
 * lone brackets when it is written, so the outer scan takes only its counts: one scan per link, not one per depth.
 */
export function nestedLinkBrackets(w: Writer, node: LinkNode): BracketCounts {
  let cache = linkBrackets.get(w)
  if (cache === undefined) linkBrackets.set(w, cache = new Map<LinkNode, BracketCounts>())
  let counts = cache.get(node)
  if (counts === undefined) {
    const scan: BracketScan = { open: [], size: 0, lone: [], loneCount: 0 }
    loneLinkBrackets(w, node.children, scan)
    cache.set(node, counts = { closers: scan.loneCount, openers: scan.size })
  }
  return counts
}

export function countedBrackets({ closers, openers }: BracketCounts, scan: BracketScan): void {
  scan.loneCount += Math.max(0, closers - scan.size)
  popBrackets(scan, closers)
  if (openers === 0) return
  const top = scan.open[scan.open.length - 1]
  if (typeof top === 'number') scan.open[scan.open.length - 1] = top + openers
  else scan.open.push(openers)
  scan.size += openers
}

/** Collect brackets that have no partner among the text of this link label; those of a nested link are counts. */
export function loneLinkBrackets(w: Writer, nodes: readonly Inline[], scan: BracketScan): void {
  for (const node of nodes) {
    if (node.type === 'text') textBracketPlaces(node, scan)
    // A nested link bounds no pairs (carve#6544): text brackets on either side pair through it.
    else if (node.type === 'link') countedBrackets(nestedLinkBrackets(w, node), scan)
    else if (node.type !== 'citation_group') loneLinkBrackets(w, writtenInlines(node) as readonly Inline[], scan)
  }
}

/** Merge two ascending escape lists without lengthening a link's write beyond its text. */
export function mergeLinkEscapes(escapes: number[], positions: readonly number[]): number[] {
  if (positions.length === 0) return escapes
  let existing = 0
  let wanted = 0
  while (existing < escapes.length && wanted < positions.length) {
    if (escapes[existing] === positions[wanted]) { existing++; wanted++ }
    else if (escapes[existing]! < positions[wanted]!) existing++
    else break
  }
  if (wanted === positions.length) return escapes
  const merged: number[] = []
  let prior = 0, next = 0
  while (prior < escapes.length || next < positions.length) {
    const at = next === positions.length || prior < escapes.length && escapes[prior]! < positions[next]!
      ? escapes[prior++]! : positions[next++]!
    if (merged.at(-1) !== at) merged.push(at)
  }
  return merged
}

/**
 * C2-W-125 case five: a bracket without a partner in link text would take the link's own closer. The rounds write these
 * brackets bare until their first parse asks for a change inside a link (`linkFallback`), so a bare closer reports the
 * kinds of what it lets form (C2-W-088, carve#6656).
 */
export function escapeLoneLinkBrackets(w: Writer, link: LinkNode): void {
  let cache = linkEscapePositions.get(w)
  if (cache === undefined) linkEscapePositions.set(w, cache = new Map<LinkNode, Map<TextNode, number[]>>())
  let byNode = cache.get(link)
  if (byNode === undefined) {
    const scan: BracketScan = { open: [], size: 0, lone: [], loneCount: 0 }
    loneLinkBrackets(w, link.children, scan)
    byNode = new Map<TextNode, number[]>()
    for (const place of [...scan.lone, ...scan.open]) {
      if (typeof place === 'number') continue
      const positions = byNode.get(place.node) ?? []
      positions.push(place.at)
      byNode.set(place.node, positions)
    }
    cache.set(link, byNode)
  }
  if (byNode.size > 0) w.sawLink = true
  if (!w.linkFallback) return
  for (const [node, positions] of byNode) {
    const current = w.escapes.get(node) ?? []
    const merged = mergeLinkEscapes(current, positions)
    if (merged === current) continue
    setEscapes(w, node, merged)
    notePlaced(w, node, current, positions)
  }
}

/** The backslashes of `positions` that `current` did not hold, which a repair that starts bare takes out again. */
export function notePlaced(w: Pick<Writer, 'linkPlaced'>,
  node: TextNode, current: readonly number[], positions: readonly number[]): void {
  const had = new Set(current)
  const placed = w.linkPlaced.get(node) ?? new Set<number>()
  for (const at of positions) if (!had.has(at)) placed.add(at)
  w.linkPlaced.set(node, placed)
}

export function linkNode(w: Writer, node: LinkNode, flags: number): string {
  return spelledLink(w, node, flags | IN_BRACKET, () => writeLink(w, node, flags))
}

function writeLink(w: Writer, node: LinkNode, flags: number): string {
  if (node.key !== undefined && node.href !== undefined) {
    const sample = w.referenceHrefSample.get(node.key)
    if (sample?.href !== node.href || sample?.refForm !== node.refForm) {
      w.keyedLinkHrefs.add(node)
      w.referenceHrefSample.set(node.key, node)
    }
  }
  const raw = rawReference(w, node, flags)
  if (raw !== null) return raw
  // A backslash before the caret would change the key; the check places it only where the link needs it.
  // C2-W-125 case eight: the caret behind a text note whose closers took the backslash stays bare.
  if (startsWithCaret(node) && !keyIsContent(node) && !w.caseEightLinks.has(node) && !caretStaysBare(w, node)) {
    escapeLeadingCaret(w, node.children, flags)
  }
  escapeLoneLinkBrackets(w, node)
  if (node.key === undefined && /[\r\n]/u.test(node.tooltip ?? '')) lose(w, node, 'tooltip')
  const content = writeEnclosed(w, node.children, flags | IN_BRACKET)
  return `[${collapsedContent(w, node, content, flags)}]${target(node, node.href, (flags & IN_CELL) !== 0,
    (flags & TICKED_CELL) !== 0)}`
}

/**
 * C2-W-075: the content of a collapsed reference folds to its key (C2-I-079). Where the written content does not, and
 * the key read as content gives the children, the key is the content.
 */
export function collapsedContent(w: ReadbackWriter & Pick<Writer, 'collapsedLabels' | 'labelReads'>,
  node: LinkNode, content: string, flags: number): string {
  const key = node.key
  if ((node.refForm !== 'collapsed' && node.refForm !== 'shortcut') || key === undefined) return content
  if (w.directSpelling) return content
  // The rounds and their passes write a reference again with the contents of earlier writes; each label trial of one
  // past the depth cap parses all of it.
  let known = w.collapsedLabels.get(node)
  const cached = known?.get(content)
  if (cached !== undefined) return cached
  const children: ParagraphNode = { type: 'paragraph', children: node.children }
  const label = (flags & IN_CELL) !== 0
    ? cellLabel(w, content, key, children)
    : foldsTo(content, key) ? content : labelLike(content, key, (candidate) => readsAsCollapsed(w, candidate, key, children))
  if (known === undefined) w.collapsedLabels.set(node, known = new Map<string, string>())
  known.set(content, label)
  return label
}

/** C2-W-075, C2-B-224: a cell reads its label with each escaped pipe a pipe, so the spellings are tried in that form. */
export function cellLabel(w: ReadbackWriter, content: string, key: string, children: ParagraphNode): string {
  const read = content.replaceAll('\\|', '|')
  if (foldsTo(read, key)) return content
  const label = labelLike(read, key, (candidate) => readsAsCellCollapsed(w, candidate.replaceAll(CELL_PIPE, ESCAPED_PIPE), key, children))
  return label === read ? content : label.replaceAll(CELL_PIPE, ESCAPED_PIPE)
}

/** `readsAsCollapsed` for a label written in a table cell. */
export function readsAsCellCollapsed(w: ReadbackWriter,
  candidate: string, key: string, children: ParagraphNode): boolean {
  const table = parseChunk(w, `| [${candidate}][] |`, null, false).children[0]
  const body = table?.type === 'table' ? table.children[0] : undefined
  const row = body?.type === 'table_body' ? body.children[0] : undefined
  const cell = row?.type === 'table_row' ? row.children[0] : undefined
  const read = cell?.children[0]?.type === 'cell_paragraph' ? cell.children[0].children : []
  const link = read.length === 1 ? read[0] : undefined
  return link?.type === 'link' && link.key === key && treesEqual({ type: 'paragraph', children: link.children }, children)
}

/** C2-W-075: the first spelling of the label `written` that folds to `key` and reads back, or `written`. */
export function labelLike(written: string, key: string, readsBack: (candidate: string) => boolean): string {
  for (const spell of [escapedLike, spacedLike]) {
    const candidate = spell(written, key)
    if (candidate !== null && readsBack(candidate)) return candidate
  }
  return readsBack(key) ? key : written
}

/** `foldLabel(content) === key`, which ends at the first difference: a label can hold the whole paragraph. */
export function foldsTo(content: string, key: string): boolean {
  let k = 0
  for (let at = spaceRunEnd(content, 0); at < content.length;) {
    if (k > 0 && key[k++] !== ' ') return false
    const end = sharedRunEnd(content, at, key, k)
    if (end < content.length && !isLabelSpace(content.charCodeAt(end))) return false
    k += end - at
    at = spaceRunEnd(content, end)
  }
  return k === key.length
}

/** The end of the run from `at` on that `key` holds at `k` too, without a space and, unless `slashes`, without a backslash. */
function sharedRunEnd(content: string, at: number, key: string, k: number, slashes = true): number {
  const length = Math.min(content.length, at + key.length - k)
  let end = at
  while (end < length) {
    const code = content.charCodeAt(end)
    if (code !== key.charCodeAt(k + end - at) || isLabelSpace(code) || (code === ESCAPE_CODE && !slashes)) break
    end++
  }
  return end
}

/** Trap: the candidate is read inside its brackets, where an edge space stays and `%%` opens no comment. */
export function readsAsCollapsed(w: Pick<Writer, 'labelReads'>,
  candidate: string, key: string, children: ParagraphNode): boolean {
  // Repeated text gives many references the same candidates; the read of one does not depend on where it stands.
  let read = w.labelReads.get(candidate)
  if (read === undefined) w.labelReads.set(candidate, read = inlineContent(`[${candidate}][]`))
  const link = read.length === 1 ? read[0] : undefined
  return link?.type === 'link' && link.key === key && treesEqual({ type: 'paragraph', children: link.children }, children)
}

/** The character as the key holds it at `k`, with its backslash or bare; null where the key holds another one. */
function spelledInKey(key: string, k: number, char: string): string | null {
  if (keyEscapes(key, k, char)) return '\\' + char
  return key[k] === char ? char : null
}

/**
 * C2-I-001, C2-I-079: the content with a backslash before each ASCII punctuation character that the key escapes and
 * none before one it holds bare, where the two differ in nothing else than those and the whitespace the fold
 * collapses; null otherwise.
 */
export function escapedLike(content: string, key: string): string | null {
  let out = ''
  let at = 0
  let k = 0
  while (at < content.length) {
    const shared = sharedRunEnd(content, at, key, k, false)
    if (shared > at) {
      out += content.slice(at, shared)
      k += shared - at
      at = shared
      continue
    }
    const char = content[at]!
    if (isLabelSpace(content.charCodeAt(at))) {
      const end = spaceRunEnd(content, at)
      out += content.slice(at, end)
      k = keyAfterSpace(key, k, end < content.length)
      at = end
      continue
    }
    if (dropsEscape(content, at, key, k)) {
      out += content[at + 1]!
      k++
      at += 2
      continue
    }
    const spelled = spelledInKey(key, k, char)
    if (spelled === null) return null
    out += spelled
    k += spelled.length
    at++
  }
  return k === key.length && foldsTo(out, key) ? out : null
}

/**
 * C2-I-079: the key with each space replaced by the matching space run between the words of the content, so that a
 * line break of the content stays where a braced form of a node around it changed the label; null where the counts differ.
 */
export function spacedLike(content: string, key: string): string | null {
  const runs: string[] = []
  let at = spaceRunEnd(content, 0)
  while (at < content.length) {
    if (!isLabelSpace(content.charCodeAt(at))) {
      at++
      continue
    }
    const end = spaceRunEnd(content, at)
    if (end < content.length) runs.push(content.slice(at, end))
    at = end
  }
  const words = key.split(' ')
  if (words.length !== runs.length + 1 || runs.every((run) => run === ' ')) return null
  return words.map((word, index) => (index === 0 ? word : runs[index - 1]! + word)).join('')
}

/** C2-I-079: the fold drops the space at the start and at the end of a label and makes one space of each run between. */
export function keyAfterSpace(key: string, k: number, inner: boolean): number {
  return k > 0 && inner && key[k] === ' ' ? k + 1 : k
}

/** C2-I-001: the content escapes an ASCII punctuation character at `at` that the key holds bare at `k`. */
export function dropsEscape(content: string, at: number, key: string, k: number): boolean {
  const next = content[at + 1]
  return content[at] === ESCAPE_MARK && next !== undefined && next !== ESCAPE_MARK &&
    key[k] === next && isAsciiPunctuation(next.charCodeAt(0))
}

/** C2-I-001: the key holds an escape of the ASCII punctuation character `char` at `k`. */
export function keyEscapes(key: string, k: number, char: string): boolean {
  return key[k] === ESCAPE_MARK && key[k + 1] === char && char !== ESCAPE_MARK && isAsciiPunctuation(char.charCodeAt(0))
}

export function spaceRunEnd(content: string, at: number): number {
  let end = at
  while (end < content.length && isLabelSpace(content.charCodeAt(end))) end++
  return end
}

export function isLabelSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10
}
