// The fix pass of `carve lint --fix`, `carve fix` and the `fix` call: each lint finding whose catalog message documents
// one replacement is rewritten to that replacement. Engine behavior, outside the specification (C2-T-003).
import { forEachSlot, sameTree, type Node } from '../src/ast.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { parse } from '../src/index.ts'
import { plusForms, plusFormStart, plusFreeSlice } from '../src/plus-free.ts'
import { planHeadingIds } from './fix-heading-ids.ts'
import { lint } from './lint.ts'
import { CATALOG, type RuleId } from './catalog.ts'
import { type LintOptions } from './types.ts'
import { type SourceEdit } from '../src/source-patch.ts'
import { FORMER_SEMANTIC_NAMES, blankAttributeBlockEnd, semanticAttributeKeyEdits } from '../src/semantic-name-form.ts'
import { emptyMemo, readAttributeBlock, type AttributeMemo } from '../src/attributes.ts'
import { fenceLineOptions, fenceLineAttributeParts } from '../src/fence-line-options.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const replacements = new Map<string, Uint8Array>()

function replacement(text: string): Uint8Array {
  let bytes = replacements.get(text)
  if (bytes === undefined) {
    bytes = encoder.encode(text)
    replacements.set(text, bytes)
  }
  return bytes
}

export interface Edit {
  start: number
  end: number
  text: string
}

/** What a fix of one finding changes, and the node it must leave where the finding started. */
export interface Plan {
  edits: Edit[]
  /** The offset, in the source before the fix, that the node must cover after it. */
  at: number
  node: Node['type']
  /** The node starts at `at`, rather than only covering it. */
  starts: boolean
}

type Fixer = (bytes: Uint8Array, start: number, end: number, codeBlocks?: readonly FenceSpan[]) => Plan | null

function pair(open: string, close: string, replaceOpen: string, replaceClose: string, node: Node['type']): Fixer {
  return (bytes, start, end) => {
    const text = decoder.decode(bytes.subarray(start, end))
    if (end - start < open.length + close.length + 1 || !text.startsWith(open) || !text.endsWith(close)) return null
    return { edits: [{ start, end: start + open.length, text: replaceOpen }, { start: end - close.length, end, text: replaceClose }],
      at: start, node, starts: true }
  }
}

function isBlank(byte: number | undefined): boolean {
  return byte === 0x20 || byte === 0x09
}

/** The run with the spaces and tabs before it and after it on its line. */
const closingHashes: Fixer = (bytes, start, end) => {
  let from = start
  while (isBlank(bytes[from - 1])) from--
  let to = end
  while (isBlank(bytes[to])) to++
  if (from === start) return null
  return { edits: [{ start: from, end: to, text: '' }], at: from, node: 'heading', starts: false }
}

const plusBullet: Fixer = (bytes, start) => (bytes[start] === 0x2b
  ? { edits: [{ start, end: start + 1, text: '-' }], at: start, node: 'list_item', starts: true }
  : null)

/** C2-W-162: the region of an effective plus form is replaced by its exact plus-free slice (C2-B-252). */
const plusAttach: Fixer = (bytes, start) => {
  const text = decoder.decode(bytes)
  const at = decoder.decode(bytes.subarray(0, start)).length
  const record = plusForms(text).find((form) => form.regionEnd >= 0 && plusFormStart(text, form) === at)
  if (record === undefined) return null
  const slice = plusFreeSlice(text, record)
  if (slice === null) return null
  const from = encoder.encode(text.slice(0, slice.start)).length
  const to = from + encoder.encode(text.slice(slice.start, slice.end)).length
  const node = record.marker || !record.prefix.endsWith('> ') ? 'list_item' : 'block_quote'
  return { edits: [{ start: from, end: to, text: slice.text }], at: from, node, starts: record.marker }
}

const thematicBreak: Fixer = (_bytes, start, end) => ({ edits: [{ start, end, text: '***' }], at: start, node: 'thematic_break', starts: true })

interface FenceSpan { start: number, end: number, keys: Set<string>, table: boolean }

function fenceSpans(bytes: Uint8Array): FenceSpan[] {
  const result: FenceSpan[] = []
  const pending: Node[] = [parse(bytes, { positions: true })]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'code_block' || node.type === 'table') && node.pos !== undefined) {
      const keys = new Set(node.attrs?.classes?.map(name => `class:${name}`))
      for (const [key] of node.attrs?.keyValues ?? []) keys.add(key.toLowerCase())
      result.push({ start: node.pos.startOffset, end: node.pos.endOffset, keys, table: node.type === 'table' })
    }
    forEachSlot(node, children => { for (const child of children) pending.push(child) })
  }
  return result
}

function listFenceContinuation(prefix: string, lineStart: number): Edit[] {
  let changed = false
  const continuation = prefix.replace(/(?<![^ >])((?:[-+*.]|[0-9]+[.)]|[A-Za-z]+[.)]) )/gu, (_match, marker: string) => {
    changed = true
    return ' '.repeat(marker.length)
  })
  if (!changed) return []
  return [{ start: lineStart, end: lineStart + encoder.encode(prefix).length, text: continuation }]
}

function previousFenceLine(bytes: Uint8Array, lineStart: number): { start: number, end: number, text: string } {
  let end = Math.max(0, lineStart - 1)
  if (end > 0 && bytes[end - 1] === 0x0d) end--
  let start = end
  while (start > 0 && bytes[start - 1] !== 0x0a) start--
  return { start, end, text: decoder.decode(bytes.subarray(start, end)) }
}

function attributeClose(bytes: Uint8Array, line: ReturnType<typeof previousFenceLine>, start: number): number | null {
  let prior = line
  while (prior.start > start && /^[^{]*%%/u.test(prior.text)) {
    prior = previousFenceLine(bytes, prior.start)
  }
  // TextDecoder strips a leading BOM, so keep the offset in source bytes.
  return prior.text.trimEnd().endsWith('}') ? bytes.lastIndexOf(0x7d, prior.end - 1) : null
}

function fenceSuffixStart(bytes: Uint8Array, lineStart: number, start: number): number {
  while (start > lineStart && isBlank(bytes[start - 1])) start--
  return start
}

/** A complete foreign option suffix can become attributes on the same parsed code block. */
const fenceTitleOptions: Fixer = (bytes, start, end, codeBlocks) => {
  const options = fenceLineOptions(decoder.decode(bytes.subarray(start, end)))
  if (options === null) return null
  let lineStart = start
  while (lineStart > 0 && bytes[lineStart - 1] !== 0x0a) lineStart--
  const opener = decoder.decode(bytes.subarray(lineStart, start))
  const match = /^(.*?)(`{3,}|~{3,})[ ]?[A-Za-z0-9_+.-]+(?:[ ]?"[^"\r\n]*")?(?:[ ]?\[[^\]\r\n]*\])?[ \t]*$/u.exec(opener)
  if (match === null) return null
  const prefix = match[1] ?? ''
  const marker = lineStart + encoder.encode(prefix).length
  const previous = previousFenceLine(bytes, lineStart)
  const listEdit = listFenceContinuation(prefix, lineStart)
  const attached = codeBlocks?.find(span => span.start < lineStart && span.end > marker)
  const parts = fenceLineAttributeParts(options, attached?.keys)
  const suffixStart = fenceSuffixStart(bytes, lineStart, start)
  const edits: Edit[] = [{ start: suffixStart, end, text: '' }]
  if (parts.length > 0 && attached !== undefined) {
    const close = attributeClose(bytes, previous, attached.start)
    if (close === null) return null
    edits.push({ start: close, end: close, text: ` ${parts.join(' ')}` })
  } else if (parts.length > 0) {
    const separator = previous.text !== '' && !attached && prefix === '' ? '\n' : ''
    edits.push({ start: lineStart, end: lineStart, text: `${separator}${prefix}{${parts.join(' ')}}\n` })
    edits.push(...listEdit)
  }
  return { edits, at: marker + 1, node: 'code_block', starts: false }
}

function afterEmptyBlocks(tail: string, at: number, memo: AttributeMemo): number[] {
  const positions = [at]
  for (let next = at + 2; tail[next] === '{';) {
    positions.push(next)
    const end = readAttributeBlock(tail, next, tail.length, memo, null)
    if (end < 0) {
      const blankEnd = blankAttributeBlockEnd(tail, next)
      if (blankEnd === undefined && !tail.startsWith('{}', next)) break
      next = blankEnd ?? next + 2
    } else next = end
  }
  return positions
}

function semanticEmptyBoundaries(tail: string): number[] {
  const memo = emptyMemo()
  for (let at = 0; tail[at] === '{';) {
    if (tail.startsWith('{}', at)) return afterEmptyBlocks(tail, at, memo)
    const end = readAttributeBlock(tail, at, tail.length, memo, null)
    if (end < 0) {
      const blankEnd = blankAttributeBlockEnd(tail, at)
      if (blankEnd === undefined) return []
      at = blankEnd
    } else at = end
  }
  return []
}

const semanticName: Fixer = (bytes, start, end) => {
  const original = decoder.decode(bytes.subarray(start, end))
  const name = original.slice(1, original.indexOf('['))
  if (!FORMER_SEMANTIC_NAMES.has(name) || !original.endsWith(']')) return null
  if (original.startsWith('^[', name.length + 2)) return null
  const openEnd = start + name.length + 2
  const edits: Edit[] = [{ start, end: openEnd, text: bytes[openEnd] === 0x5e ? '[\\' : '[' },
    { start: end - 1, end, text: `]{${name}}` }]
  let before = start - 2
  while (bytes[before] === 0x5c) before--
  if (bytes[start - 1] === 0x5e && (start - 2 - before) % 2 === 0) {
    edits.unshift({ start: start - 1, end: start, text: '\\^' })
  }
  const lineEnd = bytes.indexOf(0x0a, end)
  const tail = decoder.decode(bytes.subarray(end, lineEnd < 0 ? bytes.length : lineEnd))
  let charAt = 0
  let byteAt = end
  for (const edit of semanticAttributeKeyEdits(tail, 0)) {
    byteAt += encoder.encode(tail.slice(charAt, edit.start)).length
    const keyEnd = byteAt + encoder.encode(tail.slice(edit.start, edit.end)).length
    edits.push({ start: byteAt, end: keyEnd, text: edit.text })
    charAt = edit.end
    byteAt = keyEnd
  }
  for (const boundary of semanticEmptyBoundaries(tail)) {
    byteAt += encoder.encode(tail.slice(charAt, boundary)).length
    edits.push({ start: byteAt, end: byteAt, text: '\\' })
    charAt = boundary
  }
  return { edits,
    at: start, node: 'span', starts: true }
}

function adjacentSemanticText(node: Node, index: number, bytes: Uint8Array): Node | undefined {
  if (node.type !== 'inline_extension') return undefined
  const text = node.children[index]
  const next = node.children[index + 1]
  return text?.type === 'text' && text.pos !== undefined && next?.type === 'inline_extension'
    && next.pos !== undefined && FORMER_SEMANTIC_NAMES.has(next.name)
    && text.pos.endOffset === next.pos.startOffset && bytes[text.pos.endOffset - 1] === 0x5d ? text : undefined
}

function bracketEscapes(bytes: Uint8Array, text: Node): Edit[] {
  if (text.pos === undefined) return []
  const edits: Edit[] = []
  for (let at = text.pos.startOffset; at < text.pos.endOffset; at++) {
    if (bytes[at] !== 0x5b && bytes[at] !== 0x5d) continue
    let before = at - 1
    while (bytes[before] === 0x5c) before--
    if ((at - 1 - before) % 2 === 0) edits.push({ start: at, end: at, text: '\\' })
  }
  return edits
}

interface SemanticFixContext { brackets: Map<number, Edit[]>, withheld: Set<number> }

function startsWithSemanticFootnote(node: Node): boolean {
  if (node.type !== 'inline_extension' || node.pos === undefined) return false
  const first = node.children[0]
  return first?.type === 'inline_footnote' && first.pos?.startOffset === node.pos.startOffset + node.name.length + 2
}

function footnoteOwners(node: Node, owners: WeakSet<Node>): boolean {
  let contains = startsWithSemanticFootnote(node)
  forEachSlot(node, children => {
    for (const child of children) if (footnoteOwners(child, owners)) contains = true
  })
  if (contains && node.type === 'inline_extension') owners.add(node)
  return contains
}

function semanticBracketEdits(bytes: Uint8Array): SemanticFixContext {
  const result: SemanticFixContext = { brackets: new Map(), withheld: new Set() }
  const root = parse(bytes, { positions: true })
  const owners = new WeakSet<Node>()
  footnoteOwners(root, owners)
  const pending: { node: Node, withheld: boolean }[] = [{ node: root, withheld: false }]
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { node } = item
    const withheld = item.withheld || (node.type === 'link' && node.refForm !== undefined && node.href === undefined)
      || owners.has(node)
    if (node.type === 'inline_extension' && node.pos !== undefined) {
      if (withheld) result.withheld.add(node.pos.startOffset)
      const edits = node.children.flatMap((_, index) => {
        const text = adjacentSemanticText(node, index, bytes)
        return text === undefined ? [] : bracketEscapes(bytes, text)
      })
      if (edits.length > 0) result.brackets.set(node.pos.startOffset, edits)
    }
    forEachSlot(node, children => pending.push(...children.map(child => ({ node: child, withheld }))))
  }
  return result
}

/** Each rule whose message names one replacement, and how a finding of it is rewritten. */
type FixRule = RuleId | 'fence-title-syntax'
export const FIXES: ReadonlyMap<FixRule, Fixer> = new Map<FixRule, Fixer>([
  ['deprecated-semantic-name-form', semanticName],
  ['markdown-strong-double-star', pair('**', '**', '*', '*', 'strong')],
  ['markdown-strikethrough-double-tilde', pair('~~', '~~', '{~', '~}', 'strike')],
  ['djot-emphasis-underscore', pair('_', '_', '/', '/', 'emphasis')],
  ['djot-intraword-underscore', pair('_', '_', '{/', '/}', 'emphasis')],
  ['djot-subscript-tilde', pair('~', '~', '{,', ',}', 'subscript')],
  ['djot-superscript-caret', pair('^', '^', '{^', '^}', 'superscript')],
  ['deprecated-bare-strike', pair('~', '~', '{~', '~}', 'strike')],
  ['deprecated-bare-highlight', pair('=', '=', '{=', '=}', 'highlight')],
  ['djot-plus-bullet', plusBullet],
  ['plus-attach', plusAttach],
  ['heading-closing-hashes', closingHashes],
  ['thematic-break-spelling', thematicBreak],
  ['fence-title-syntax', fenceTitleOptions],
])
const FIXES_BY_CODE: ReadonlyMap<string, Fixer> = FIXES

export interface FixResult {
  output: string
  /** The number of fixes applied, by rule; a rule that applied none is absent. */
  applied: Readonly<Partial<Record<FixRule, number>>>
}

interface Candidate {
  rule: string
  plan: Plan
  line: number
  column: number
  key: string
}

function lineStarts(bytes: Uint8Array): number[] {
  const starts = [0]
  for (let at = 0; at < bytes.length; at++) if (bytes[at] === 0x0a) starts.push(at + 1)
  return starts
}

function lineAt(starts: readonly number[], offset: number): number {
  let low = 0
  let high = starts.length
  while (low + 1 < high) {
    const middle = (low + high) >>> 1
    if (starts[middle]! <= offset) low = middle
    else high = middle
  }
  return low + 1
}

function sameEdits(left: Plan, right: Plan): boolean {
  return left.edits.length === right.edits.length &&
    left.edits.every((edit, index) => edit.start === right.edits[index]?.start && edit.end === right.edits[index]?.end &&
      edit.text === right.edits[index]?.text)
}

function hasPriorFenceAttributeShape(bytes: Uint8Array, entry: Diagnostic): boolean {
  if (entry.code !== 'fence-title-syntax' || entry.range === undefined) return false
  let lineStart = entry.range.startOffset
  while (lineStart > 0 && bytes[lineStart - 1] !== 0x0a) lineStart--
  const prior = previousFenceLine(bytes, lineStart).text
  return prior.trimEnd().endsWith('}') || prior.includes('%%')
}

function fixableEntry(entry: Diagnostic): boolean {
  return (entry.channel === 'lint' || entry.code === 'fence-title-syntax' && entry.channel === 'parse')
    && entry.file === undefined && entry.range !== undefined &&
    (entry.code === 'snippet-in-heading-id' || FIXES_BY_CODE.has(entry.code))
}

/** C2-B-180: line options on the opener of a delimited table would become attributes of the table. */
function onDelimitedTable(entry: Diagnostic, spans: readonly FenceSpan[]): boolean {
  const at = entry.range?.startOffset ?? -1
  return entry.code === 'fence-title-syntax' && spans.some((span) => span.table && span.start < at && span.end > at)
}

function planForEntry(bytes: Uint8Array, entry: Diagnostic, headingPlans: ReadonlyMap<number, Plan>,
  semanticPlans: SemanticFixContext, codeBlocks: readonly FenceSpan[]): Plan | null {
  if (!fixableEntry(entry) || entry.range === undefined) return null
  if (entry.code === 'deprecated-semantic-name-form' && semanticPlans.withheld.has(entry.range.startOffset)) return null
  const plan = entry.code === 'snippet-in-heading-id' ? headingPlans.get(entry.range.startOffset) ?? null
    : FIXES_BY_CODE.get(entry.code)?.(bytes, entry.range.startOffset, entry.range.endOffset, codeBlocks) ?? null
  if (plan !== null && onDelimitedTable(entry, codeBlocks)) return null
  if (plan !== null && entry.code === 'deprecated-semantic-name-form') {
    plan.edits.push(...(semanticPlans.brackets.get(entry.range.startOffset) ?? []))
  }
  return plan
}

/** Two rules that report one range with different replacements leave it to the author. */
function candidates(bytes: Uint8Array, entries: readonly Diagnostic[], settings?: LintOptions): Candidate[] {
  const byRange = new Map<string, Candidate[]>()
  const starts = lineStarts(bytes)
  const ordinals = new Map<string, number>()
  const headingPlans = entries.some((entry) => entry.code === 'snippet-in-heading-id')
    ? planHeadingIds(bytes, settings) : new Map<number, Plan>()
  const semanticPlans = entries.some(entry => entry.code === 'deprecated-semantic-name-form')
    ? semanticBracketEdits(bytes) : { brackets: new Map<number, Edit[]>(), withheld: new Set<number>() }
  const codeBlocks = entries.some(entry => hasPriorFenceAttributeShape(bytes, entry))
    ? fenceSpans(bytes) : []
  for (const entry of entries) {
    const plan = planForEntry(bytes, entry, headingPlans, semanticPlans, codeBlocks)
    if (plan === null || entry.range === undefined) continue
    const key = `${entry.range.startOffset}:${entry.range.endOffset}`
    const line = lineAt(starts, entry.range.startOffset)
    const group = `${entry.code}:${line}`
    const ordinal = ordinals.get(group) ?? 0
    ordinals.set(group, ordinal + 1)
    byRange.set(key, [...(byRange.get(key) ?? []), {
      rule: entry.code, plan, line, column: entry.range.startOffset - starts[line - 1]!, key: `${group}:${ordinal}`,
    }])
  }
  const result: Candidate[] = []
  for (const group of byRange.values()) {
    if (group.every((candidate) => sameEdits(candidate.plan, group[0]!.plan))) result.push(group[0]!)
  }
  return result
}

function lowerBound(sorted: readonly number[], value: number): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sorted[middle]! < value) low = middle + 1
    else high = middle
  }
  return low
}

function select(found: readonly Candidate[]): Candidate[] {
  const starts = [...new Set(found.flatMap((candidate) => candidate.plan.edits.map((edit) => edit.start)))].sort((a, b) => a - b)
  const greatestEnd = new Array<number>(starts.length + 1).fill(0)
  const prefixEnd = (before: number): number => {
    let at = lowerBound(starts, before)
    let end = 0
    while (at > 0) {
      end = Math.max(end, greatestEnd[at]!)
      at -= at & -at
    }
    return end
  }
  const take = (edit: Edit): void => {
    let at = lowerBound(starts, edit.start) + 1
    while (at < greatestEnd.length) {
      greatestEnd[at] = Math.max(greatestEnd[at]!, edit.end)
      at += at & -at
    }
  }
  const chosen: Candidate[] = []
  for (const candidate of [...found].sort((a, b) => a.plan.at - b.plan.at)) {
    if (candidate.plan.edits.some((edit) => prefixEnd(edit.end) > edit.start)) continue
    for (const edit of candidate.plan.edits) take(edit)
    chosen.push(candidate)
  }
  return chosen
}

function apply(bytes: Uint8Array, chosen: readonly Candidate[]): Uint8Array {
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

function offsetMap(chosen: readonly Candidate[]): (offset: number) => number {
  const edits = chosen.flatMap((candidate) => candidate.plan.edits).sort((a, b) => a.end - b.end)
  const shifts: number[] = []
  let shift = 0
  for (const edit of edits) {
    shift += replacement(edit.text).length - (edit.end - edit.start)
    shifts.push(shift)
  }
  return (offset) => {
    let low = 0
    let high = edits.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (edits[middle]!.end <= offset && edits[middle]!.start < offset) low = middle + 1
      else high = middle
    }
    return offset + (shifts[low - 1] ?? 0)
  }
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

function heldBySpan(candidate: Candidate, at: number, group: SpanGroup | undefined,
  index: number, text: SpanGroup | undefined): boolean {
  if (candidate.plan.starts && group?.spans[index]?.start === at) return true
  if (!candidate.plan.starts && (group?.maxEnds[index] ?? -1) >= at) return true
  // A two-star pair next to a word is literal both before and after the fix. Its single-star
  // replacement need not form a strong node (C2-I-049), but must remain text at that place.
  return candidate.rule === 'markdown-strong-double-star' && containsSpan(text, at)
}

function spans(bytes: Uint8Array): Span[] {
  const result: Span[] = []
  const pending: unknown[] = [parse(bytes, { positions: true })]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node !== 'object' || node === null) continue
    const record = node as Record<string, unknown>
    const pos = record['pos'] as { startOffset: number, endOffset: number } | undefined
    if (typeof record['type'] === 'string' && pos !== undefined) result.push({ type: record['type'], start: pos.startOffset, end: pos.endOffset })
    for (const value of Object.values(record)) if (Array.isArray(value)) pending.push(...(value as unknown[]))
  }
  return result
}

/** A fix holds only where its node stands in the fixed source; the others are left for the author. */
function verified(bytes: Uint8Array, chosen: readonly Candidate[]): Candidate[] {
  let kept = [...chosen]
  for (let round = 0; round < 4 && kept.length > 0; round++) {
    const found = spans(apply(bytes, kept))
    const byType = new Map<string, { spans: Span[], maxEnds: number[] }>()
    for (const span of found) {
      let group = byType.get(span.type)
      if (group === undefined) {
        group = { spans: [], maxEnds: [] }
        byType.set(span.type, group)
      }
      group.spans.push(span)
    }
    for (const group of byType.values()) {
      group.spans.sort((a, b) => a.start - b.start)
      let maxEnd = -1
      for (const span of group.spans) {
        maxEnd = Math.max(maxEnd, span.end)
        group.maxEnds.push(maxEnd)
      }
    }
    const map = offsetMap(kept)
    const holding = kept.filter((candidate) => {
      const at = map(candidate.plan.at)
      const group = byType.get(candidate.plan.node)
      if (group === undefined && candidate.rule !== 'markdown-strong-double-star') return false
      let low = 0
      let high = group?.spans.length ?? 0
      while (low < high) {
        const middle = (low + high) >>> 1
        if (group!.spans[middle]!.start <= at) low = middle + 1
        else high = middle
      }
      return heldBySpan(candidate, at, group, low - 1, byType.get('text'))
    })
    if (holding.length === kept.length) return kept
    kept = holding
  }
  return []
}

/** A bare span can be forced without changing its meaning when another fix meets it at a delimiter. */
function braced(candidate: Candidate): Candidate | null {
  const { edits, node } = candidate.plan
  if ((node !== 'emphasis' && node !== 'strong') || edits.length !== 2) return null
  const marker = node === 'emphasis' ? '/' : '*'
  if (edits[0]?.text !== marker || edits[1]?.text !== marker) return null
  return { ...candidate, plan: { ...candidate.plan, edits: [
    { ...edits[0], text: `{${marker}` }, { ...edits[1], text: `${marker}}` },
  ] } }
}

function counts(entries: readonly Diagnostic[]): Map<string, number> {
  const result = new Map<string, number>()
  for (const entry of entries) result.set(entry.code, (result.get(entry.code) ?? 0) + 1)
  return result
}

/** A plus-free rewrite may make a literal plus report a new hint while preserving the tree. */
function equivalentPlusRewrite(before: string, after: string, chosen: readonly Candidate[]): boolean {
  if (chosen.length === 0 || !chosen.every((candidate) => candidate.rule === 'plus-attach')) return false
  const { srcByteLength: _beforeLength, ...beforeTree } = parse(before, { positions: false })
  const { srcByteLength: _afterLength, ...afterTree } = parse(after, { positions: false })
  return sameTree(beforeTree, afterTree)
}

function evaluated(bytes: Uint8Array, plans: readonly Candidate[], before: Map<string, number>, settings: LintOptions):
  { excess: number, commentShaped: boolean, findings: Diagnostic[] } {
  const source = decoder.decode(bytes)
  const output = decoder.decode(apply(bytes, plans))
  const findings = lint(output, settings)
  let excess = 0
  let commentShaped = false
  for (const [code, count] of counts(findings)) {
    const increase = count - (before.get(code) ?? 0)
    if (increase > 0) {
      if (code === 'plus-refused' && equivalentPlusRewrite(source, output, plans)) continue
      excess += increase
      if (code === 'comment-shaped-emphasis') commentShaped = true
    }
  }
  return { excess, commentShaped, findings }
}

/** Keep the fix pass from introducing a lint finding at a meeting of independent edits. */
function quiet(
  bytes: Uint8Array, chosen: Candidate[], original: readonly Diagnostic[], settings: LintOptions,
): { chosen: Candidate[], findings: Diagnostic[] } | null {
  if (chosen.length === 0) return null
  const before = counts(original)
  let current = chosen
  let result = evaluated(bytes, current, before, settings)
  if (result.excess === 0) return { chosen: current, findings: result.findings }
  // Bracing an inline delimiter can resolve a comment-shaped span, not a block or line finding.
  if (!result.commentShaped) return { chosen: current, findings: result.findings }
  // Try the inner delimiter class first. One batch covers many repeated collisions without a lint and parse per span.
  for (const node of ['emphasis', 'strong'] as const) {
    const trial = current.map((candidate) => candidate.plan.node === node ? braced(candidate) ?? candidate : candidate)
    if (trial.every((candidate, index) => candidate === current[index])) continue
    if (verified(bytes, trial).length !== trial.length) continue
    const next = evaluated(bytes, trial, before, settings)
    if (next.excess < result.excess) {
      current = trial
      result = next
    }
    if (result.excess === 0) return { chosen: current, findings: result.findings }
    if (!result.commentShaped) break
  }
  // A later pass can resolve a warning exposed by an earlier replacement.
  return { chosen: current, findings: result.findings }
}

/** C2-T-049: the options of the lint run that finds what to fix; each rule keeps its lint default (C2-T-031, C2-W-156). */
export function fixOptions(options: LintOptions): LintOptions {
  return { ...options }
}

const MAX_PASSES = 10

function sites(entries: readonly Diagnostic[], bytes: Uint8Array): Map<string, number> {
  const result = new Map<string, number>()
  const starts = lineStarts(bytes)
  for (const entry of entries) {
    if (entry.range === undefined) continue
    const key = `${entry.code}:${lineAt(starts, entry.range.startOffset)}`
    result.set(key, (result.get(key) ?? 0) + 1)
  }
  return result
}

/** A pass counts its fixes in a map; `fixSource` turns the total into the record of `FixResult`. */
interface PassCounts { output: string, applied: Map<string, number> }

interface RunResult extends PassCounts { chosen: Candidate[], findings: readonly Diagnostic[] }

function runPasses(source: string, settings: LintOptions, excluded: ReadonlySet<string>, original: readonly Diagnostic[]): RunResult {
  const applied = new Map<string, number>()
  const selected: Candidate[] = []
  let bytes: Uint8Array = encoder.encode(source)
  let findings: readonly Diagnostic[] = original
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const found = candidates(bytes, findings, settings).filter((candidate) => !excluded.has(candidate.key))
    if (found.length === 0) break
    const batch = quiet(bytes, verified(bytes, select(found)), findings, settings)
    if (batch === null) break
    bytes = apply(bytes, batch.chosen)
    findings = batch.findings
    selected.push(...batch.chosen)
    for (const candidate of batch.chosen) applied.set(candidate.rule, (applied.get(candidate.rule) ?? 0) + 1)
  }
  return { output: decoder.decode(bytes), applied, chosen: selected, findings }
}

interface Site { line: number, column: number }

/** A migration notice on the fixed source reports how a 0.1 or Djot reader reads it, so it does not withhold a fix (CC-1354). */
const NOTICES: ReadonlySet<string> = new Set(Object.entries(CATALOG).filter(([, row]) => row.default === 'upgrade').map(([id]) => id))

function addedSites(
  after: readonly Diagnostic[], output: string, baseline: Map<string, number>, originalSites: Map<string, number>,
  allowPlusRefused: boolean,
): Site[] | null {
  const badCodes = new Set([...counts(after)].filter(([code, count]) =>
    !(allowPlusRefused && code === 'plus-refused') && !NOTICES.has(code) && count > (baseline.get(code) ?? 0))
    .map(([code]) => code))
  if (badCodes.size === 0) return null
  const bytes = encoder.encode(output)
  const afterSites = sites(after, bytes)
  const starts = lineStarts(bytes)
  const found: Site[] = []
  for (const entry of after) {
    if (!badCodes.has(entry.code) || entry.range === undefined) continue
    const line = lineAt(starts, entry.range.startOffset)
    const key = `${entry.code}:${line}`
    if ((afterSites.get(key) ?? 0) > (originalSites.get(key) ?? 0)) {
      found.push({ line, column: entry.range.startOffset - starts[line - 1]! })
    }
  }
  return found
}

function excludeCause(sites: readonly Site[], excluded: Set<string>, chosen: readonly Candidate[]): boolean {
  let grew = false
  const visited = new Set<string>()
  for (const site of sites) {
    const key = `${site.line}:${site.column}`
    if (visited.has(key)) continue
    visited.add(key)
    const eligible = chosen.filter((candidate) => !excluded.has(candidate.key) &&
      (candidate.line < site.line || (candidate.line === site.line && candidate.column <= site.column)))
    const cause = eligible.sort((a, b) => b.line - a.line || b.column - a.column)[0]
    if (cause === undefined) continue
    excluded.add(cause.key)
    grew = true
  }
  return grew
}

interface ClosedPassResult extends PassCounts { settled: boolean, findings: readonly Diagnostic[] }

function excludeIncomplete(result: RunResult, excluded: Set<string>): boolean {
  const remaining: ReadonlySet<string> = new Set(result.findings.map((finding) => finding.code))
  const incomplete = new Set([...result.applied.keys()].filter((rule) => rule !== 'snippet-in-heading-id'
    && rule !== 'deprecated-semantic-name-form' && rule !== 'fence-title-syntax' && remaining.has(rule)))
  let grew = false
  for (const candidate of result.chosen) {
    if (!incomplete.has(candidate.rule) || excluded.has(candidate.key)) continue
    excluded.add(candidate.key)
    grew = true
  }
  return grew
}

function fixClosedPass(source: string, options: LintOptions, previous?: readonly Diagnostic[]): ClosedPassResult {
  const settings: LintOptions = { ...fixOptions(options) }
  delete settings.includes
  const original = previous ?? lint(source, settings)
  const sourceBytes = encoder.encode(source)
  const baseline = counts(original)
  const originalSites = sites(original, sourceBytes)
  const excluded = new Set<string>()
  for (let attempt = 0; attempt <= sourceBytes.length; attempt++) {
    const result = runPasses(source, settings, excluded, original)
    if (result.applied.size === 0) return { output: source, applied: new Map(), settled: true, findings: original }
    // Do not report a rule as fixed when an unfixable occurrence of that rule remains.
    // Withhold all of its edits together; independent rules can still be applied.
    if (excludeIncomplete(result, excluded)) continue
    const allowPlusRefused = result.findings.some((finding) => finding.code === 'plus-refused')
      && equivalentPlusRewrite(source, result.output, result.chosen)
    const bad = addedSites(result.findings, result.output, baseline, originalSites, allowPlusRefused)
    if (bad === null) return { output: result.output, applied: result.applied,
      settled: candidates(encoder.encode(result.output), result.findings, settings).length === 0, findings: result.findings }
    if (!excludeCause(bad, excluded, result.chosen)) break
  }
  return { output: source, applied: new Map(), settled: true, findings: original }
}

/** The source with every fix applied that verifies, pass after pass until a pass changes nothing. */
export function fixSource(source: string, options: LintOptions): FixResult {
  const applied = new Map<string, number>()
  let output = source
  let findings: readonly Diagnostic[] | undefined
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const result = fixClosedPass(output, options, findings)
    if (result.output === output) break
    output = result.output
    findings = result.findings
    for (const [rule, count] of result.applied) applied.set(rule, (applied.get(rule) ?? 0) + count)
    if (result.settled) break
  }
  return { output, applied: Object.freeze(Object.fromEntries(applied)) }
}

/** The rules a fix rewrites. */
/** The --rules option names lint rules; the parse-channel fence repair still runs by default. */
export const FIXABLE_RULES: readonly RuleId[] = Object.freeze([
  ...[...FIXES.keys()].filter((rule): rule is RuleId => rule !== 'fence-title-syntax'),
  'snippet-in-heading-id',
])

/** The edits that fix one lint finding of `source`, or null where the rule has no fix or the fix would not hold. */
export function fixEditsFor(source: string, diagnostic: Diagnostic): SourceEdit[] | null {
  const bytes = encoder.encode(source)
  if (diagnostic.range === undefined || diagnostic.range.endOffset > bytes.length) return null
  const found = candidates(bytes, [diagnostic])
  if (found.length === 0 || verified(bytes, found).length === 0) return null
  return found[0]!.plan.edits.map((edit) => ({ startOffset: edit.start, endOffset: edit.end, replacement: edit.text }))
}
