// Readback parsing and its bounded caches for writer repair (C2-W-088, C2-W-133).
import type { DocumentNode } from './ast.ts'
import type { LayoutTrace } from './ast-inline.ts'
import { buildSource } from './ast-blocks.ts'
import { createLayoutTrace } from './layout.ts'
import { applyExtensions } from './extensions/claims.ts'
import type { KeptTrees, ParseCache, ReadbackWriter } from './write-state.ts'

/** C2-W-133: only a charged parse can exhaust the allowance for settling provisional losses. */
export class RecoveryLimit extends Error {}

function chargeWork(w: ReadbackWriter, size: number): void {
  if (w.work.recoveryLimit !== undefined && w.work.chars + size > w.work.recoveryLimit) {
    unrepeatable(w)
    throw new RecoveryLimit()
  }
  w.work.chars += size
}

/** What the repairs of a document may parse at least, however small it is (C2-W-133). */
export const WORK_FLOOR = 24_000_000

/** A link spelling that asked for a parse is not kept: its next writing has to charge the parse again. */
function noteParse(w: ReadbackWriter): void {
  w.linkSpellings?.noteParse()
}

/** A cached AST alone cannot supply the source fragments of a continued cell. */
export function parseRecovery(w: ReadbackWriter, source: string, trace: LayoutTrace): DocumentNode {
  chargeReadback(w, source)
  return parsedTree(w, source, w.linkKeys, true, false, trace)
}

/** The longest source whose tree `parseChunk` keeps, which a second read is not charged for. */
export const CACHED_SOURCE = 8192

/** The tree of `src`, one block of the document that `w` writes. Each call is counted in `w.parses`. */
export function parseChunk(w: ReadbackWriter, src: string, linkKeys: ReadonlySet<string> | null = w.linkKeys,
  positions = true): DocumentNode {
  noteParse(w)
  const plain = positions && plainParse(w, linkKeys)
  const cacheable = plain && src.length <= CACHED_SOURCE
  const cache = w.parseCache
  const cached = cacheable ? cache.trees.get(src) : undefined
  if (cached !== undefined && cached !== null) return logged(w, src, cached)
  const charge = noteCharge(w, src, cacheable)
  if (cached === undefined) {
    chargeWork(w, src.length)
    w.parses++
  }
  // A longer source that one of the last rounds wrote again is counted as a parse, but its tree is reused.
  const recent = plain && !cacheable ? recentTree(cache, src) : undefined
  if (recent !== undefined) return recent
  const parsed = aheadTree(cache, src, plain) ?? parsedTree(w, src, linkKeys, positions, cacheable)
  if (cacheable) remember(cache, src, parsed, cached === null)
  else if (plain) rememberRecent(cache, src, parsed)
  keepCharged(charge, cacheable, parsed)
  return parsed
}

/** A kept tree is logged too: a second write is charged its parse where the tree is no longer kept. */
function logged(w: ReadbackWriter, src: string, tree: DocumentNode): DocumentNode {
  w.work.log?.charges.push([src, tree, true])
  return tree
}

function recentTree(cache: ParseCache, src: string): DocumentNode | undefined {
  return cache.recent.find((entry) => entry[0] === src)?.[1]
}

function aheadTree(cache: ParseCache, src: string, plain: boolean): DocumentNode | undefined {
  return plain && cache.ahead?.[0] === src ? cache.ahead[1] : undefined
}

// The readback trees kept across groups, and the longest source kept.
const MAX_READ_TREES = 64
const MAX_READ_TREE_CHARS = 8192

/**
 * `parseChunk` without positions. Where that parse reads nothing but its source, a tree of the same source, from any
 * group, stands in; the parse is charged as made either way.
 */
export function readbackParse(w: ReadbackWriter, src: string): DocumentNode {
  if (!plainParse(w, w.linkKeys) || src.length > MAX_READ_TREE_CHARS) return parseChunk(w, src, w.linkKeys, false)
  const kept = w.readTrees.get(src)
  if (kept !== undefined) {
    chargeReadback(w, src)
    return kept
  }
  return keepReadTree(w, src, parseChunk(w, src, w.linkKeys, false))
}

/** `readbackParse` for a source that `parseChunk` reads next: its tree has the positions and stands in for that parse. */
export function readbackAhead(w: ReadbackWriter, src: string): DocumentNode {
  const short = src.length <= MAX_READ_TREE_CHARS
  if (!plainParse(w, w.linkKeys) || (short && w.readTrees.has(src))) return readbackParse(w, src)
  chargeReadback(w, src)
  const tree = parsedTree(w, src, w.linkKeys, true, false)
  w.parseCache.ahead = [src, tree]
  return short ? keepReadTree(w, src, tree) : tree
}

function keepReadTree(w: ReadbackWriter, src: string, tree: DocumentNode): DocumentNode {
  if (w.readTrees.size >= MAX_READ_TREES) w.readTrees.clear()
  w.readTrees.set(src, tree)
  w.readTreeVersion++
  return tree
}

/** The tree of `src` without positions, for a shortcut whose caller charges the parse it saves. */
export function readUncharged(w: ReadbackWriter, src: string): DocumentNode {
  return parsedTree(w, src, w.linkKeys, false, false)
}

/** What `parseChunk` charges for a parse without positions, where a kept result of the same source stands in. */
export function chargeReadback(w: ReadbackWriter, src: string): void {
  noteParse(w)
  noteCharge(w, src, false)
  chargeWork(w, src.length)
  w.parses++
}

/** A short tree that `parseChunk` keeps is kept for the pass that stands in for this one too. */
function keepCharged(charge: [string, DocumentNode | null, boolean] | null, cacheable: boolean, parsed: DocumentNode): void {
  if (charge !== null && cacheable) charge[1] = parsed
}

/** Records a parse that a pass of the repair makes, for a pass that stands in for it (write-passes.ts). */
function noteCharge(w: ReadbackWriter, src: string, cacheable: boolean): [string, DocumentNode | null, boolean] | null {
  const { log } = w.work
  if (w.pass === null && log === null) return null
  const charge: [string, DocumentNode | null, boolean] = [src, null, cacheable]
  w.pass?.charges.push(charge)
  log?.charges.push(charge)
  return charge
}

/** C2-W-133: what `parseChunk` charges for `src` where a replayed pass of the repair stands for the parse. */
export function chargeParse(w: ReadbackWriter, src: string, tree: DocumentNode | null, cacheable: boolean): void {
  w.work.log?.charges.push([src, tree, cacheable])
  const cached = cacheable ? w.parseCache.trees.get(src) : undefined
  if (cached !== undefined && cached !== null) return
  if (cached === undefined) {
    chargeWork(w, src.length)
    w.parses++
  }
  if (cacheable && tree !== null) remember(w.parseCache, src, tree, cached === null)
}

// The passes of one repair write the sources of earlier passes again (write-passes.ts); the trees kept for them are
// bounded by count and by characters, past the last two.
const RECENT_TREES = 16
const RECENT_CHARS = 2_000_000

/** Whether a parse of the writer reads nothing but its source, so a tree of the same source can stand in for it. */
function plainParse(w: ReadbackWriter, linkKeys: ReadonlySet<string> | null): boolean {
  return w.extensions.length === 0 && w.abbreviations.size === 0 && (linkKeys === null || linkKeys.size === 0)
}

function rememberRecent(cache: ParseCache, src: string, parsed: DocumentNode): void {
  cache.version++
  cache.recent.unshift([src, parsed])
  let chars = 0
  let keep = 0
  for (const [kept] of cache.recent) {
    chars += kept.length
    if (keep >= RECENT_TREES || (keep >= 2 && chars > RECENT_CHARS)) break
    keep++
  }
  cache.recent.length = keep
}

/** A line that can be a continuation row (C2-B-184), behind any container prefix. The anchor keeps a run of `+` linear. */
const CONTINUATION_ROW = /(?:^|\n)[^+\n]*\+[^\n]*\|/

function mayHoldContinuationRow(source: string): boolean {
  return source.includes('+') && CONTINUATION_ROW.test(source)
}

const joinedTraces = new WeakMap<DocumentNode, LayoutTrace>()

/**
 * What the trace of a parse of `source` holds about its joined rows, for the tree that such a parse gave: the pieces of
 * their text and the ranges of the rows. It is undefined where that parse kept none.
 */
export function joinedTrace(tree: DocumentNode, source: string): LayoutTrace | undefined {
  return joinedTraces.get(tree) ?? (mayHoldContinuationRow(source) ? undefined : createLayoutTrace())
}

/** The rest of the trace would hold the block tree of the parse as long as its tree. */
function keepJoined(tree: DocumentNode, { joined, blocks }: LayoutTrace): void {
  const kept: LayoutTrace = { ...createLayoutTrace(), joined }
  for (const [node, block] of blocks) if (node.type === 'table_row' && node.pos === undefined) kept.blocks.set(node, block)
  joinedTraces.set(tree, kept)
}

// A source whose tree `trees` or `readTrees` gave up is counted as `parseChunk` counts it, but its tree is reused.
function parsedTree(w: ReadbackWriter, src: string, linkKeys: ReadonlySet<string> | null, positions: boolean,
  cacheable: boolean, trace: LayoutTrace | null = null): DocumentNode {
  const store = w.parseCache.kept
  const short = src.length <= MAX_PARSED_SOURCE
  const trees = !short ? null : cacheable ? store.parsed : !positions && plainParse(w, linkKeys) ? store.bare : null
  const known = trees?.get(src)
  if (known !== undefined) return known
  const extensions = w.extensions
  const own = trace === null && positions && mayHoldContinuationRow(src) ? createLayoutTrace() : null
  const source = { ...buildSource(src, positions || extensions.length > 0, w.abbreviations, trace ?? own,
    extensions.length > 0, linkKeys), source: src }
  const parsed = applyExtensions(source, extensions, w.spellClaimed).document
  if (own !== null) keepJoined(parsed, own)
  if (trees !== null) keepTree(store, trees, src, parsed)
  return parsed
}

function keepTree(store: KeptTrees, trees: Map<string, DocumentNode>, src: string, parsed: DocumentNode): void {
  if (trees.size >= MAX_PARSED_TREES || store.chars + src.length > MAX_PARSED_CHARS) {
    store.parsed.clear()
    store.bare.clear()
    store.chars = 0
  }
  trees.set(src, parsed)
  store.chars += src.length
}

// The kept trees only spare a parse: what a parse is charged stays that of `trees` and `readTrees`.
const MAX_PARSED_TREES = 8192
const MAX_PARSED_SOURCE = 4096
const MAX_PARSED_CHARS = 262_144

// The characters of the sources whose trees the parse cache keeps on first sight; the blocks it reuses are short.
const MAX_TREE_CHARS = 16_384

/**
 * A repeated source keeps its tree from its second parse on, so each source is parsed uncounted at most once, which is
 * no longer than its counted first parse: the repair limit (C2-W-133) still bounds the work.
 */
function remember(cache: ParseCache, src: string, parsed: DocumentNode, repeated: boolean): void {
  cache.version++
  if (!repeated && cache.trees.size >= 128) {
    cache.trees.clear()
    cache.treeChars = 0
  }
  const kept = repeated || cache.treeChars + src.length <= MAX_TREE_CHARS
  if (kept) cache.treeChars += src.length
  cache.trees.set(src, kept ? parsed : null)
}

/** The tree of the whole written document, for the check of C2-W-144; it is no repair parse of a group. */
export function parseWritten(w: ReadbackWriter, src: string): DocumentNode {
  const extensions = w.extensions
  return applyExtensions(buildSource(src, true, w.abbreviations, null, extensions.length > 0, w.linkKeys), extensions,
    w.spellClaimed).document
}

/** `parseWritten`, with the tree that the repair of its only block kept where that read nothing but the same source. */
export function parseRepaired(w: ReadbackWriter, src: string): DocumentNode {
  if (!plainParse(w, w.linkKeys)) return parseWritten(w, src)
  const { trees, recent, kept } = w.parseCache
  for (const source of [src, src.replace(/\n$/u, '')]) {
    const tree = trees.get(source) ?? kept.parsed.get(source) ?? recent.find((entry) => entry[0] === source)?.[1]
    if (tree !== undefined) return tree
  }
  return parseWritten(w, src)
}

/** C2-W-133: whether the repair of the group has parsed more than its limit. */
export function exhausted(w: ReadbackWriter): boolean {
  const reached = w.work.chars > w.work.limit
  if (reached) unrepeatable(w)
  return reached
}

/** Charges the characters of a short text that is read without a parse of the group. */
export function chargeText(work: ReadbackWriter['work'], size: number): void {
  work.chars += size
  work.log?.charges.push(size)
}

/** Notes that a second write of the group would be charged in another way (write-mode-memo.ts). */
export function unrepeatable(w: Pick<ReadbackWriter, 'work'>): void {
  if (w.work.log !== null) w.work.log.unrepeatable = true
}

/** Notes what a test of the budget asked for beside the charges. */
export function noteBudget(w: Pick<ReadbackWriter, 'work'>, size: number, spent: boolean): void {
  if (w.work.log === null) return
  w.work.log.reserve = Math.max(w.work.log.reserve, size)
  if (spent) w.work.log.unrepeatable = true
}
