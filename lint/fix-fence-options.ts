// The fix of `fence-title-syntax` (C2-T-049): the line options of a fence move to an attribute line of the same code block.
import { forEachSlot, type Node } from '../src/ast.ts'
import { emptyMemo, readAttributeBlock } from '../src/attributes.ts'
import { fenceLineOptions, fenceLineAttributeParts } from '../src/fence-line-options.ts'
import { parse } from '../src/index.ts'
import { type Edit, type Region } from './fix-map.ts'
import { apply, editMap, type Candidate, type Plan } from './fix-verify.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

/** A code block or a table, with the names of its attributes. */
export interface FenceSpan extends Region { keys: ReadonlySet<string>, table: boolean }

/** The code blocks and tables of a tree, in source order. */
export function fenceSpans(document: Node): FenceSpan[] {
  const result: FenceSpan[] = []
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'code_block' || node.type === 'table') && node.pos !== undefined) {
      const keys = new Set(node.attrs?.classes?.map(name => `class:${name}`))
      for (const [key] of node.attrs?.keyValues ?? []) keys.add(key.toLowerCase())
      result.push({ start: node.pos.startOffset, end: node.pos.endOffset, keys, table: node.type === 'table' })
    }
    forEachSlot(node, children => { for (const child of children) pending.push(child) })
  }
  return result.sort((a, b) => a.start - b.start)
}

/** The innermost of the sorted `spans` around `at`. */
function spanAround(spans: readonly FenceSpan[], at: number): FenceSpan | undefined {
  let low = 0
  let high = spans.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (spans[middle]!.start <= at) low = middle + 1
    else high = middle
  }
  const span = spans[low - 1]
  return span !== undefined && span.end > at ? span : undefined
}

/** A list marker, or the marker of a footnote or a description. */
const MARKER = /[-+*.]|[0-9]+[.)]|[A-Za-z]+[.)]|:|\[\^(?:\\.|[^\]\\])*\]:/uy
/** What follows a marker and its attributes: its spaces and the box of a task (C2-B-046). */
const TASK = / +(?:\[[ xX_/!\->?]\] )?/uy

function matchEnd(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at
  return pattern.test(text) ? pattern.lastIndex : -1
}

/** The end of the marker at `at` with its attributes (C2-B-101), its spaces and its task box, or -1. */
function markerEnd(prefix: string, at: number): number {
  let end = matchEnd(MARKER, prefix, at)
  while (end > 0 && prefix[end] === '{') end = readAttributeBlock(prefix, end, prefix.length, emptyMemo(), null)
  return end > 0 ? matchEnd(TASK, prefix, end) : -1
}

/** The prefix of the next line in the containers that `prefix` opens or continues, or null where it holds other text. */
function continuationOf(prefix: string): string | null {
  let result = ''
  for (let at = 0; at < prefix.length;) {
    const char = prefix[at]!
    if (char === ' ' || char === '\t' || char === '>') {
      result += char
      at++
      continue
    }
    const end = markerEnd(prefix, at)
    if (end < 0) return null
    result += ' '.repeat([...prefix.slice(at, end)].length)
    at = end
  }
  return result
}

/** The offset behind a byte order mark, which is no part of the first line. */
function textStart(bytes: Uint8Array): number {
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
}

/** The line that ends before the line break at `lineStart - 1`. */
function previousLine(bytes: Uint8Array, lineStart: number): { start: number, end: number, text: string } {
  const first = textStart(bytes)
  let end = Math.max(first, lineStart - 1)
  if (end > first && bytes[end - 1] === 0x0d) end--
  let start = end
  while (start > first && bytes[start - 1] !== 0x0a) start--
  return { start, end, text: decoder.decode(bytes.subarray(start, end)) }
}

function attributeClose(bytes: Uint8Array, line: ReturnType<typeof previousLine>, start: number): number | null {
  let prior = line
  while (prior.start > start && /^[^{]*%%/u.test(prior.text)) {
    prior = previousLine(bytes, prior.start)
  }
  return prior.text.trimEnd().endsWith('}') ? bytes.lastIndexOf(0x7d, prior.end - 1) : null
}

function suffixStartOf(bytes: Uint8Array, lineStart: number, start: number): number {
  while (start > lineStart && (bytes[start - 1] === 0x20 || bytes[start - 1] === 0x09)) start--
  return start
}

function lineBreakAfter(bytes: Uint8Array, at: number): string {
  const feed = bytes.indexOf(0x0a, at)
  return feed > 0 && bytes[feed - 1] === 0x0d ? '\r\n' : '\n'
}

/** The edits that write the attribute line directly above the fence, and those that write a blank line above it too. */
function insertions(bytes: Uint8Array, lineStart: number, prefix: string,
  attributes: string): { edits: Edit[], other: Edit[] | null } | null {
  const continuation = continuationOf(prefix)
  if (continuation === null) return null
  const eol = lineBreakAfter(bytes, lineStart)
  const line = `${prefix}${attributes}${eol}`
  const insert = (text: string): Edit => ({ start: lineStart, end: lineStart, text })
  if (continuation !== prefix) {
    const end = lineStart + encoder.encode(prefix).length
    return { edits: [insert(line), { start: lineStart, end, text: continuation }], other: null }
  }
  const direct = [insert(line)]
  if (/^[ \t]*$/u.test(previousLine(bytes, lineStart).text)) return { edits: direct, other: null }
  const apart = [insert(`${prefix.trimEnd()}${eol}${line}`)]
  return prefix === '' ? { edits: apart, other: direct } : { edits: direct, other: apart }
}

/** A complete foreign option suffix can become attributes on the same parsed code block. */
export function fenceOptionsPlan(bytes: Uint8Array, start: number, end: number, spans: readonly FenceSpan[]): Plan | null {
  const options = fenceLineOptions(decoder.decode(bytes.subarray(start, end)))
  if (options === null) return null
  let lineStart = start
  while (lineStart > textStart(bytes) && bytes[lineStart - 1] !== 0x0a) lineStart--
  const opener = decoder.decode(bytes.subarray(lineStart, start))
  const match = /^(.*?)(`{3,}|~{3,})[ ]?[A-Za-z0-9_+.-]+(?:[ ]?"[^"\r\n]*")?(?:[ ]?\[[^\]\r\n]*\])?[ \t]*$/u.exec(opener)
  const block = spanAround(spans, start)
  // C2-B-180: on the opener of a delimited table they would become attributes of the table.
  if (match === null || block === undefined || block.table) return null
  const prefix = match[1] ?? ''
  const at = lineStart + encoder.encode(prefix).length + 1
  const attached = block.start < lineStart && lineStart > textStart(bytes)
  const parts = fenceLineAttributeParts(options, attached ? block.keys : undefined)
  const removal: Edit = { start: suffixStartOf(bytes, lineStart, start), end, text: '' }
  const plan = (edits: Edit[], other: Edit[] | null): Plan => ({ edits: [removal, ...edits], at, node: 'code_block', starts: false,
    fence: { block: block.start, parts, other: other === null ? null : [removal, ...other] } })
  if (parts.length === 0) return plan([], null)
  if (attached) {
    const close = attributeClose(bytes, previousLine(bytes, lineStart), block.start)
    return close === null ? null : plan([{ start: close, end: close, text: ` ${parts.join(' ')}` }], null)
  }
  const inserted = insertions(bytes, lineStart, prefix, `{${parts.join(' ')}}`)
  return inserted === null ? null : plan(inserted.edits, inserted.other)
}

/** A value of a tree as JSON holds it. */
type Value = string | number | boolean | null | undefined | readonly Value[] | Fields
interface Fields { readonly [key: string]: Value }
const PLACES: ReadonlySet<string> = new Set(['pos', 'segments', 'srcByteLength'])

function fieldsOf(node: object): Fields {
  return node as Fields
}

function isList(value: Value): value is readonly Value[] {
  return Array.isArray(value)
}

function isFields(value: Value): value is Fields {
  return typeof value === 'object' && value !== null && !isList(value)
}

function listed(value: Value, added: readonly Value[]): readonly Value[] | undefined {
  const own = value !== undefined && isList(value) ? value : []
  return own.length + added.length === 0 ? undefined : [...own, ...added]
}

function withParts(attrs: Value, parts: readonly string[]): Fields {
  const own = isFields(attrs) ? attrs : {}
  const classes = parts.filter((part) => part.startsWith('.')).map((part) => part.slice(1))
  const keyValues = parts.filter((part) => !part.startsWith('.')).map((part) => part.split('='))
  return { ...own, classes: listed(own['classes'], classes), keyValues: listed(own['keyValues'], keyValues) }
}

function regionOf({ type, pos }: Fields, around: Region): Region {
  if (type === undefined || !isFields(pos)) return around
  const { startOffset: start, endOffset: end } = pos
  return typeof start === 'number' && typeof end === 'number' ? { start, end } : around
}

/** The ranges of the innermost nodes of `before` that differ in `after`, apart from places and the `expected` attributes. */
function differences(before: Node, after: Node, expected: ReadonlyMap<number, readonly string[]>): Region[] {
  const found: Region[] = []
  const compareFields = (left: Fields, right: Fields, around: Region): void => {
    const region = regionOf(left, around)
    const parts = left['type'] === 'code_block' ? expected.get(region.start) ?? [] : []
    const own = parts.length === 0 ? left : { ...left, attrs: withParts(left['attrs'], parts) }
    for (const key of new Set([...Object.keys(own), ...Object.keys(right)])) {
      if (!PLACES.has(key)) compare(own[key], right[key], region)
    }
  }
  const compare = (left: Value, right: Value, around: Region): void => {
    if (Object.is(left, right)) return
    if (isList(left) && isList(right) && left.length === right.length) left.forEach((item, at) => { compare(item, right[at], around) })
    else if (isFields(left) && isFields(right)) compareFields(left, right, around)
    else found.push(around)
  }
  compareFields(fieldsOf(before), fieldsOf(after), { start: 0, end: Number.POSITIVE_INFINITY })
  return found
}

function partKey(part: string): string {
  return part.startsWith('.') ? `class:${part.slice(1)}` : part.slice(0, part.indexOf('='))
}

function within(kept: readonly Candidate[], regions: readonly Region[]): Candidate[] {
  const sorted = [...regions].sort((a, b) => a.start - b.start)
  let next = 0
  let end = 0
  return [...kept].sort((a, b) => a.plan.at - b.plan.at).filter(({ plan }) => {
    for (; (sorted[next]?.start ?? Number.POSITIVE_INFINITY) <= plan.at; next++) end = Math.max(end, sorted[next]!.end)
    return plan.at < end
  })
}

/** The fixes to write in another way: those whose block misses an attribute, or else those that can explain a difference. */
function failing(kept: readonly Candidate[], after: Node, regions: readonly Region[]): ReadonlySet<Candidate> {
  const spans = fenceSpans(after)
  const map = editMap(kept)
  const unheld = kept.filter(({ plan }) => {
    const span = spanAround(spans, map.before(plan.at))
    return span === undefined || span.table || plan.fence?.parts.every((part) => span.keys.has(partKey(part))) !== true
  })
  if (unheld.length > 0) return new Set(unheld)
  const near = within(kept, regions)
  const apart = near.filter(({ plan }) => plan.edits.some(({ text }) => /^[ \t>]*\r?\n/u.test(text)))
  return new Set(apart.length > 0 ? apart : near.length > 0 ? near : kept)
}

/** The rounds that may each respell or leave out single fixes. After them all that are left stay as written. */
const ROUNDS = 8

/**
 * C2-T-049: the fixes after which the source reads as the same tree, apart from the attributes they move to their code
 * blocks. `left` takes the starts of the findings whose fix has no such form.
 */
export function sameTreeFixes(bytes: Uint8Array, chosen: readonly Candidate[], left: Set<number>): Candidate[] {
  const before = parse(bytes, { positions: true })
  let kept = [...chosen]
  for (let round = 0; kept.length > 0; round++) {
    const after = parse(apply(bytes, kept), { positions: true })
    const expected = new Map(kept.map(({ plan }) => [plan.fence?.block ?? -1, plan.fence?.parts ?? []]))
    const regions = differences(before, after, expected)
    if (regions.length === 0) return kept
    const failed = round < ROUNDS ? failing(kept, after, regions) : new Set(kept)
    kept = kept.flatMap((candidate) => {
      if (!failed.has(candidate)) return [candidate]
      const { fence } = candidate.plan
      if (round < ROUNDS && fence !== undefined && fence.other !== null) {
        return [{ ...candidate, plan: { ...candidate.plan, edits: fence.other, fence: { ...fence, other: null } } }]
      }
      left.add(candidate.range.start)
      return []
    })
  }
  return kept
}
