// Applying the fixes of one pass, and the check that each leaves its construct in the fixed source.
import { type Node } from '../src/ast.ts'
import { parse } from '../src/index.ts'
import { alwaysHolds, braced } from './fix-bare-marks.ts'
import { EditMap, type Edit, type Region } from './fix-map.ts'

const encoder = new TextEncoder()
const replacements = new Map<string, Uint8Array>()

function replacement(text: string): Uint8Array {
  let bytes = replacements.get(text)
  if (bytes === undefined) {
    bytes = encoder.encode(text)
    replacements.set(text, bytes)
  }
  return bytes
}

/** What a fix of one finding changes, and the node it must leave where the finding started. */
export interface Plan {
  edits: Edit[]
  /** The offset, in the source before the fix, that the node must cover after it. */
  at: number
  node: Node['type']
  /** The node starts at `at`, rather than only covering it. */
  starts: boolean
  /** For a span that may be written bare or braced: where it ends in the source before the fix. */
  spanEnd?: number
  /** For the options of a fence: where its code block starts, the attributes it gets, and the edits that write them otherwise. */
  fence?: { block: number, parts: readonly string[], other: Edit[] | null }
}

export interface Candidate {
  rule: string
  plan: Plan
  line: number
  column: number
  key: string
  /** The range of the finding. */
  range: Region
}

export function apply(bytes: Uint8Array, chosen: readonly Candidate[]): Uint8Array {
  const edits = chosen.flatMap((candidate) => candidate.plan.edits).sort((a, b) => a.start - b.start)
  const parts: Uint8Array[] = []
  let at = 0
  for (const edit of edits) {
    parts.push(bytes.subarray(at, edit.start), replacement(edit.text))
    at = edit.end
  }
  parts.push(bytes.subarray(at))
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

export function editMap(chosen: readonly Candidate[]): EditMap {
  return new EditMap(chosen.flatMap((candidate) => candidate.plan.edits))
}

interface Span { type: string, start: number, end: number }
interface SpanGroup { spans: Span[], maxEnds: number[] }

function containsSpan(group: SpanGroup | undefined, at: number): boolean {
  if (group === undefined) return false
  let low = 0
  let high = group.spans.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (group.spans[middle]!.start <= at) low = middle + 1
    else high = middle
  }
  return (group.maxEnds[low - 1] ?? -1) > at
}

interface Positioned { type?: string, pos?: { startOffset: number, endOffset: number }, caption?: Positioned }

function spans(bytes: Uint8Array): Span[] {
  const result: Span[] = []
  const pending: unknown[] = [parse(bytes, { positions: true })]
  while (pending.length > 0) {
    const node = pending.pop()
    if (typeof node !== 'object' || node === null) continue
    const { type, pos, caption } = node as Positioned
    if (type !== undefined && pos !== undefined) {
      // The caption of a code block is not code.
      const end = type === 'code_block' ? caption?.pos?.startOffset : undefined
      result.push({ type, start: pos.startOffset, end: end ?? pos.endOffset })
    }
    // `caption` is the only slot that holds one node.
    pending.push(caption, ...Object.values(node).filter(Array.isArray).flat() as unknown[])
  }
  return result
}

export type SpanIndex = ReadonlyMap<string, SpanGroup>

function spanGroup(found: Span[]): SpanGroup {
  const group: SpanGroup = { spans: found.sort((a, b) => a.start - b.start), maxEnds: [] }
  let maxEnd = -1
  for (const span of group.spans) {
    maxEnd = Math.max(maxEnd, span.end)
    group.maxEnds.push(maxEnd)
  }
  return group
}

function spanIndex(bytes: Uint8Array): SpanIndex {
  const byType = new Map<string, Span[]>()
  for (const span of spans(bytes)) {
    const same = byType.get(span.type)
    if (same === undefined) byType.set(span.type, [span])
    else same.push(span)
  }
  return new Map([...byType].map(([type, found]) => [type, spanGroup(found)]))
}

/** The index of the last span that starts at or before `at`, or -1. */
function lastFrom({ spans: found }: SpanGroup, at: number): number {
  let low = 0
  let high = found.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (found[middle]!.start <= at) low = middle + 1
    else high = middle
  }
  return low - 1
}

function holds(candidate: Candidate, at: number, index: SpanIndex): boolean {
  const group = index.get(candidate.plan.node)
  if (group === undefined) return false
  const last = lastFrom(group, at)
  return candidate.plan.starts ? group.spans[last]?.start === at : (group.maxEnds[last] ?? -1) >= at
}

/** The span starts and ends where the fix wrote its marks. Its range takes in the attributes behind the last mark. */
function holdsWhole(candidate: Candidate, map: EditMap, index: SpanIndex, output: Uint8Array): boolean {
  const at = map.before(candidate.plan.at)
  if (!holds(candidate, at, index)) return false
  if (candidate.plan.spanEnd === undefined) return true
  const group = index.get(candidate.plan.node)
  const found = group?.spans[lastFrom(group, at)]?.end ?? -1
  const end = map.before(candidate.plan.spanEnd)
  return found === end || (found > end && output[end] === 0x7b)
}

/** The fixes that hold, and the nodes of the source with them applied. */
export interface Verified { chosen: Candidate[], index: SpanIndex }

/** The rounds that may drop fixes with one form. */
const DROP_ROUNDS = 4

/**
 * The rounds that each brace or leave out only the spans that failed. After them all bare ones that can fail are braced,
 * and after as many again all braced ones are left out.
 */
const SPAN_ROUNDS = 10

/** The fixes of the next round: a bare span that failed is braced, and a braced one is left out and added to `spanless`. */
function respelled(kept: readonly Candidate[], failing: (candidate: Candidate) => boolean, round: number, spanless: Set<number>,
  bytes: Uint8Array): Candidate[] {
  const unsure = (candidate: Candidate): boolean => failing(candidate) || !alwaysHolds(bytes, candidate)
  return kept.flatMap((candidate) => {
    if (candidate.plan.spanEnd === undefined) return failing(candidate) ? [] : [candidate]
    const form = braced(candidate)
    if (!(round < (form === null ? 2 * SPAN_ROUNDS : SPAN_ROUNDS) ? failing(candidate) : unsure(candidate))) return [candidate]
    if (form !== null) return [form]
    spanless.add(candidate.range.start)
    return []
  })
}

/**
 * A fix holds only where its node stands in the fixed source; the others are left for the author. Null where none holds.
 * `spanless` takes the starts of the findings that make no span in either form.
 */
export function verified(bytes: Uint8Array, chosen: readonly Candidate[], spanless: Set<number> = new Set()): Verified | null {
  let kept = [...chosen]
  let drops = 0
  for (let round = 0; kept.length > 0; round++) {
    const output = apply(bytes, kept)
    const index = spanIndex(output)
    const map = editMap(kept)
    const failed = new Set(kept.filter((candidate) => !holdsWhole(candidate, map, index, output)))
    if (failed.size === 0) return { chosen: kept, index }
    if ([...failed].some((candidate) => candidate.plan.spanEnd === undefined) && ++drops === DROP_ROUNDS) return null
    kept = respelled(kept, (candidate) => failed.has(candidate), round, spanless, bytes)
  }
  return null
}

/** The edits of one pass, the source they apply to, and where they moved the text. */
export interface Batch { bytes: Uint8Array, chosen: readonly Candidate[], map: EditMap }

const FENCE = /^[ \t>]*(?:`{3,}|~{3,})/u

/** The lines of a code block below its opener, which can stand below attribute lines. */
function codeBody(bytes: Uint8Array, { type, start, end }: Span): Span {
  const decoder = new TextDecoder()
  for (let at = start; at < end;) {
    const feed = bytes.indexOf(0x0a, at)
    const next = feed < 0 || feed >= end ? end : feed + 1
    if (FENCE.test(decoder.decode(bytes.subarray(at, next)))) return { type, start: next, end }
    at = next
  }
  return { type, start, end }
}

const VERBATIM = ['comment', 'frontmatter', 'code', 'math', 'raw_inline']

/** The text that is read as it stands. The opener of a code block takes block fixes, but no inline ones: its title is literal. */
interface Verbatim { block: SpanGroup, inline: SpanGroup }

function verbatim(bytes: Uint8Array, index: SpanIndex): Verbatim {
  const of = (types: readonly string[]): Span[] => types.flatMap((type) => index.get(type)?.spans ?? [])
  const fenced = of(['code_block', 'raw_block'])
  const other = of(VERBATIM)
  return { block: spanGroup([...fenced.map((span) => codeBody(bytes, span)), ...other]), inline: spanGroup([...fenced, ...other]) }
}

const BLOCKS: ReadonlySet<Node['type']> = new Set(['list_item', 'block_quote', 'heading', 'thematic_break', 'code_block'])

/** The label of a definition has no inline nodes, so only a block is looked for again after later passes. */
function stands(candidate: Candidate, at: number, index: SpanIndex): boolean {
  return !BLOCKS.has(candidate.plan.node) || holds(candidate, at, index)
}

/** The plus fixes of a pass that themselves stand in code: the text below a fence without a closer belongs to it. */
function plusInCode({ bytes, chosen }: Batch): ReadonlySet<Candidate> {
  const plus = chosen.filter((candidate) => candidate.rule === 'plus-attach')
  const output = apply(bytes, plus)
  const map = editMap(plus)
  const code = verbatim(output, spanIndex(output))
  return new Set(plus.filter((candidate) => containsSpan(code.block, map.before(candidate.plan.at))))
}

/** Where an offset stands after some passes, or null where one of them replaced the text around it. */
function finalPlaces(offset: number, batches: readonly Batch[]): readonly [number, number] | null {
  let before = offset
  let after = offset
  for (const { map } of batches) {
    const first = map.places(before)
    const last = map.places(after)
    if (first === null || last === null) return null
    before = first[0]
    after = last[1]
  }
  return [before, after]
}

/**
 * C2-T-049: the edits whose replacement no longer stands in the output of all passes, as the offsets of their findings in
 * the source. A later pass can turn the text around an earlier edit into code, as the second mark of `+ +` before a fence
 * does. `index` holds the nodes of the output.
 */
export function displaced(output: Uint8Array, index: SpanIndex, batches: readonly Batch[]): number[] {
  const code = verbatim(output, index)
  const result: number[] = []
  for (const [pass, batch] of batches.entries()) {
    const later = batches.slice(pass + 1)
    let plus: ReadonlySet<Candidate> | undefined
    const inOwnCode = (candidate: Candidate): boolean =>
      candidate.rule === 'plus-attach' && (plus ??= plusInCode(batch)).has(candidate)
    for (const candidate of batch.chosen) {
      const { plan } = candidate
      const live = (at: number, literal: SpanGroup): boolean => !containsSpan(literal, at) || inOwnCode(candidate)
      const places = finalPlaces(batch.map.before(plan.at), later)
      const own = BLOCKS.has(plan.node) ? code.block : code.inline
      // A heading id also edits the references elsewhere, and a pair its closer.
      const editLives = ({ start }: Edit): boolean => {
        if (start === plan.at) return true // The check of `places` covers it.
        const literal = plan.node === 'code_block' ? own : code.inline
        return finalPlaces(batch.map.before(start), later)?.some((at) => live(at, literal)) ?? true
      }
      if ((places?.some((at) => stands(candidate, at, index) && live(at, own)) ?? true) && plan.edits.every(editLives)) continue
      result.push(batches.slice(0, pass).reduceRight((at, { map }) => map.source(at), candidate.range.start))
    }
  }
  return result
}
