// The fix pass of `carve lint --fix`, `carve fix` and the `fix` call: each lint finding whose catalog message documents
// one replacement is rewritten to that replacement. Engine behavior, outside the specification (C2-T-003).
import { forEachSlot, sameTree, type Node } from '../src/ast.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { parse, type ParseOptions } from '../src/index.ts'
import { plusForms, plusFormStart, plusFreeSlice } from '../src/plus-free.ts'
import { type PlusRecord } from '../src/state.ts'
import { planHeadingIds } from './fix-heading-ids.ts'
import { RuleLimit } from './fix-limit.ts'
import { type Edit, type EditMap, type Region } from './fix-map.ts'
import { KeptLabels, lostUses, ProtectedText, readReferences, type References } from './fix-references.ts'
import { apply, displaced, editMap, verified, type Batch, type Candidate, type Plan, type SpanIndex, type Verified } from './fix-verify.ts'
import { lint } from './lint.ts'
import { CATALOG, type RuleId } from './catalog.ts'
import { type LintOptions } from './types.ts'
import { type SourceEdit } from '../src/source-patch.ts'
import { FORMER_SEMANTIC_NAMES, blankAttributeBlockEnd, semanticAttributeKeyEdits } from '../src/semantic-name-form.ts'
import { emptyMemo, readAttributeBlock, type AttributeMemo } from '../src/attributes.ts'
import { fenceLineOptions, fenceLineAttributeParts } from '../src/fence-line-options.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
type Fixer = (bytes: Uint8Array, start: number, end: number, prepared: Prepared) => Plan | null

/** What the fixers of one pass read of the whole source, built once for all its findings. */
interface Prepared { codeBlocks: readonly FenceSpan[], plus: PlusSource | null }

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

/** The decoded source and its first effective plus form at each line start, by byte offset. */
interface PlusSource { text: string, forms: ReadonlyMap<number, PlusRecord> }

function plusSource(bytes: Uint8Array): PlusSource {
  const text = decoder.decode(bytes)
  const starts = plusForms(text).filter((form) => form.regionEnd >= 0).map((form) => ({ form, at: plusFormStart(text, form) }))
  const forms = new Map<number, PlusRecord>()
  let at = 0
  let offset = 0
  for (const start of starts.sort((a, b) => a.at - b.at)) {
    offset += encoder.encode(text.slice(at, start.at)).length
    at = start.at
    if (!forms.has(offset)) forms.set(offset, start.form)
  }
  return { text, forms }
}

/** C2-W-162: the region of an effective plus form is replaced by its exact plus-free slice (C2-B-252). */
const plusAttach: Fixer = (bytes, start, _end, { plus }) => {
  const record = plus?.forms.get(start)
  if (plus === null || record === undefined) return null
  const slice = plusFreeSlice(plus.text, record)
  if (slice === null) return null
  const end = start + encoder.encode(plus.text.slice(slice.start, slice.end)).length
  const node = record.marker || !record.prefix.endsWith('> ') ? 'list_item' : 'block_quote'
  return { edits: [{ start, end, text: slice.text, lines: bytes.subarray(start, end) }], at: start, node, starts: record.marker }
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
  return prior.text.trimEnd().endsWith('}') ? bytes.lastIndexOf(0x7d, prior.end - 1) : null
}

function fenceSuffixStart(bytes: Uint8Array, lineStart: number, start: number): number {
  while (start > lineStart && isBlank(bytes[start - 1])) start--
  return start
}

/** A complete foreign option suffix can become attributes on the same parsed code block. */
const fenceTitleOptions: Fixer = (bytes, start, end, { codeBlocks }) => {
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
  const attached = codeBlocks.find(span => span.start < lineStart && span.end > marker)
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
  semanticPlans: SemanticFixContext, prepared: Prepared): Plan | null {
  if (!fixableEntry(entry) || entry.range === undefined) return null
  if (entry.code === 'deprecated-semantic-name-form' && semanticPlans.withheld.has(entry.range.startOffset)) return null
  const plan = entry.code === 'snippet-in-heading-id' ? headingPlans.get(entry.range.startOffset) ?? null
    : FIXES_BY_CODE.get(entry.code)?.(bytes, entry.range.startOffset, entry.range.endOffset, prepared) ?? null
  if (plan !== null && onDelimitedTable(entry, prepared.codeBlocks)) return null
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
  const prepared: Prepared = {
    codeBlocks: entries.some(entry => hasPriorFenceAttributeShape(bytes, entry)) ? fenceSpans(bytes) : [],
    plus: entries.some(entry => entry.code === 'plus-attach') ? plusSource(bytes) : null,
  }
  for (const entry of entries) {
    const plan = planForEntry(bytes, entry, headingPlans, semanticPlans, prepared)
    if (plan === null || entry.range === undefined) continue
    const key = `${entry.range.startOffset}:${entry.range.endOffset}`
    const line = lineAt(starts, entry.range.startOffset)
    const group = `${entry.code}:${line}`
    const ordinal = ordinals.get(group) ?? 0
    ordinals.set(group, ordinal + 1)
    byRange.set(key, [...(byRange.get(key) ?? []), {
      rule: entry.code, plan, line, column: entry.range.startOffset - starts[line - 1]!, key: `${group}:${ordinal}`,
      range: { start: entry.range.startOffset, end: entry.range.endOffset },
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
  bytes: Uint8Array, checked: Verified | null, original: readonly Diagnostic[], settings: LintOptions,
): Verified & { findings: Diagnostic[] } | null {
  if (checked === null) return null
  const before = counts(original)
  let { chosen: current, index } = checked
  let result = evaluated(bytes, current, before, settings)
  if (result.excess === 0) return { chosen: current, index, findings: result.findings }
  // Bracing an inline delimiter can resolve a comment-shaped span, not a block or line finding.
  if (!result.commentShaped) return { chosen: current, index, findings: result.findings }
  // Try the inner delimiter class first. One batch covers many repeated collisions without a lint and parse per span.
  for (const node of ['emphasis', 'strong'] as const) {
    const trial = current.map((candidate) => candidate.plan.node === node ? braced(candidate) ?? candidate : candidate)
    if (trial.every((candidate, at) => candidate === current[at])) continue
    const braces = verified(bytes, trial)
    if (braces?.chosen.length !== trial.length) continue
    const next = evaluated(bytes, trial, before, settings)
    if (next.excess < result.excess) {
      current = trial
      index = braces.index
      result = next
    }
    if (result.excess === 0) return { chosen: current, index, findings: result.findings }
    if (!result.commentShaped) break
  }
  // A later pass can resolve a warning exposed by an earlier replacement.
  return { chosen: current, index, findings: result.findings }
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

interface RunResult extends PassCounts {
  batches: Batch[]
  /** The nodes of the output, or null where no pass changed the source. */
  index: SpanIndex | null
  findings: readonly Diagnostic[]
  /** The protected text of the output, or null where a pass rewrote a block around it: that ends the run. */
  kept: ProtectedText | null
}

/** The offsets of findings that stay as written, since the finished fix would not hold their replacement. */
type Marks = ReadonlySet<number>

function movedMarks(marks: Marks, map: EditMap): Marks {
  return new Set([...marks].flatMap((at) => map.places(at) ?? []))
}

/** What a run leaves alone: single findings, the labels of references that would be lost, and all rules but `only`. */
interface Withheld { keys: Set<string>, rules: Set<string>, marks: Marks, text: ProtectedText, only: string | undefined }

/** An id line above the heading changes no label. */
function keepsLabels(rule: string): boolean {
  return rule === 'snippet-in-heading-id'
}

/** The edit of a bullet is its marker, though the finding holds the whole item. */
function meets(text: ProtectedText, rule: string, { start, end }: Region): boolean {
  return text.touches(start, rule === 'djot-plus-bullet' ? start + 1 : end)
}

function allowed(candidate: Candidate, { keys, rules, marks, only }: Withheld, text: ProtectedText): boolean {
  return !keys.has(candidate.key) && !rules.has(candidate.rule) && !marks.has(candidate.range.start) &&
    (only === undefined || candidate.rule === only) &&
    (keepsLabels(candidate.rule) || !meets(text, candidate.rule, candidate.range))
}

function runPasses(source: string, settings: LintOptions, withheld: Withheld, original: readonly Diagnostic[]): RunResult {
  const applied = new Map<string, number>()
  const batches: Batch[] = []
  let index: SpanIndex | null = null
  let marks = withheld.marks
  let kept: ProtectedText | null = withheld.text
  let bytes: Uint8Array = encoder.encode(source)
  let findings: readonly Diagnostic[] = original
  for (let pass = 0; pass < MAX_PASSES && kept !== null; pass++) {
    const text: ProtectedText = kept
    const current: Marks = marks
    const found = candidates(bytes, findings, settings).filter((candidate) => allowed(candidate, { ...withheld, marks: current }, text))
    if (found.length === 0) break
    const batch = quiet(bytes, verified(bytes, select(found)), findings, settings)
    if (batch === null) break
    const map = editMap(batch.chosen)
    batches.push({ bytes, chosen: batch.chosen, map })
    index = batch.index
    bytes = apply(bytes, batch.chosen)
    findings = batch.findings
    marks = movedMarks(marks, map)
    kept = text.moved(map)
    for (const candidate of batch.chosen) applied.set(candidate.rule, (applied.get(candidate.rule) ?? 0) + 1)
  }
  return { output: decoder.decode(bytes), applied, batches, index, findings, kept }
}

function chosenOf({ batches }: RunResult): Candidate[] {
  return batches.flatMap((batch) => batch.chosen)
}

interface Site { line: number, column: number }

/** A migration notice on the fixed source reports how a 0.1 or Djot reader reads it, so it does not withhold a fix (CC-1354). */
const NOTICES: ReadonlySet<string> = new Set(Object.entries(CATALOG).filter(([, row]) => row.default === 'upgrade').map(([id]) => id))

const SEPARATOR_ROW = 'markdown-table-separator-row'

/** `bulletFixed`: a separator row that a `+` bullet shows was already wrong in the source, so it does not withhold the bullet. */
function addedSites(
  after: readonly Diagnostic[], output: string, baseline: Map<string, number>, originalSites: Map<string, number>,
  allowPlusRefused: boolean, bulletFixed: boolean,
): Site[] {
  const badCodes = new Set([...counts(after)].filter(([code, count]) =>
    !(allowPlusRefused && code === 'plus-refused') && !NOTICES.has(code) &&
    !(bulletFixed && code === SEPARATOR_ROW) && count > (baseline.get(code) ?? 0))
    .map(([code]) => code))
  if (badCodes.size === 0) return []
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

/** The attempts that hold back one edit per site. After them the number doubles, which bounds the attempts. */
const SINGLE_EXCLUSIONS = 20

function laterSite(a: Site, b: Site): number {
  return b.line - a.line || b.column - a.column
}

/** Holds back the last `count` edits at or before each site. */
function excludeCause(sites: readonly Site[], excluded: Set<string>, chosen: readonly Candidate[], count: number): boolean {
  const before = excluded.size
  const edits = chosen.filter((candidate) => !excluded.has(candidate.key)).sort(laterSite)
  let at = 0
  let previous: Site | undefined
  for (const site of [...sites].sort(laterSite)) {
    if (previous !== undefined && laterSite(previous, site) === 0) continue
    previous = site
    while (at < edits.length && laterSite(edits[at]!, site) < 0) at++
    for (const { key } of edits.slice(at, at + count)) excluded.add(key)
    at = Math.min(edits.length, at + count)
  }
  return excluded.size > before
}

interface ClosedPassResult extends PassCounts {
  settled: boolean
  findings: readonly Diagnostic[]
  batches: readonly Batch[]
  index: SpanIndex | null
}

/** Whether edits of an incomplete rule are now withheld. */
function excludeIncomplete(result: RunResult, { keys: excluded, rules }: Withheld, limit: RuleLimit): boolean {
  const { kept } = result
  const remaining: ReadonlySet<string> = new Set(result.findings.filter(({ code, range }) => range === undefined || kept === null ||
    !meets(kept, code, { start: range.startOffset, end: range.endOffset })).map((finding) => finding.code))
  const incomplete = new Set([...result.applied.keys()].filter((rule) => rule !== 'snippet-in-heading-id'
    && rule !== 'deprecated-semantic-name-form' && rule !== 'fence-title-syntax' && remaining.has(rule)))
  let grew = false
  for (const candidate of chosenOf(result)) {
    if (!incomplete.has(candidate.rule) || excluded.has(candidate.key)) continue
    excluded.add(candidate.key)
    grew = true
  }
  if (!grew) return false
  for (const rule of limit.exhausted(result.batches[MAX_PASSES - 1]?.chosen, incomplete)) rules.add(rule)
  return true
}

/** The runs that each may keep the labels of more references; after them every label is kept. */
const LABEL_ROUNDS = 10

/** The fix attempts of one source: each leaves out more, until the fixes add no finding and lose no reference. */
class ClosedPass {
  readonly #source: string
  readonly #settings: LintOptions
  readonly #includes: LintOptions['includes']
  readonly #original: readonly Diagnostic[]
  readonly #baseline: Map<string, number>
  readonly #originalSites: Map<string, number>
  #references: References | undefined
  #labels: KeptLabels | undefined
  readonly #withheld: Withheld
  readonly #limit = new RuleLimit()
  #labelRounds = 0
  #exclusions = 0
  /** `strict`: every new finding withholds its cause, also a separator row that a bullet shows. */
  #guard: 'bullets' | 'without breaks' | 'strict' = 'bullets'

  constructor(source: string, options: LintOptions, original: readonly Diagnostic[], marks: Marks, only?: string) {
    const { includes, ...settings } = options
    const bytes = encoder.encode(source)
    this.#source = source
    this.#settings = settings
    this.#includes = includes
    this.#original = original
    this.#withheld = { keys: new Set(), rules: new Set(), marks, text: new ProtectedText([]), only }
    this.#baseline = counts(original)
    this.#originalSites = sites(original, bytes)
  }

  run(): ClosedPassResult {
    for (;;) {
      const result = runPasses(this.#source, this.#settings, this.#withheld, this.#original)
      if (result.applied.size === 0) {
        if (this.#retriesStrictly()) continue
        break
      }
      const lost = this.#lostSites(result)
      if (lost === null) continue
      // Do not report a rule as fixed when an unfixable occurrence of that rule remains.
      // Withhold all of its edits together; independent rules can still be applied.
      if (excludeIncomplete(result, this.#withheld, this.#limit) || this.#leavesBreaks(result)) continue
      const bad = [...lost, ...this.#addedSites(result)]
      if (bad.length === 0) return { ...result, settled: this.#settled(result) }
      const count = 2 ** Math.max(0, this.#exclusions++ - SINGLE_EXCLUSIONS)
      if (!excludeCause(bad, this.#withheld.keys, chosenOf(result), count)) break
    }
    return { output: this.#source, applied: new Map(), settled: true, findings: this.#original, batches: [], index: null }
  }

  #read(source: string, bytes: Uint8Array): References {
    const { headingIds, extensions } = this.#settings
    const options: ParseOptions = { positions: true }
    if (headingIds !== undefined) options.headingIds = headingIds
    if (extensions !== undefined) options.extensions = extensions
    if (this.#includes !== undefined && source.includes('{{ ')) options.includes = this.#includes
    return readReferences(parse(bytes, options), bytes)
  }

  /** Null where the labels of a lost reference are now kept, or the sites of those that no label edit explains. */
  #lostSites(result: RunResult): Site[] | null {
    const references = this.#references ??= this.#read(this.#source, encoder.encode(this.#source))
    if (references.uses.length === 0) return []
    const bytes = encoder.encode(result.output)
    const lost = lostUses(references, this.#read(result.output, bytes), result.batches.map((batch) => batch.map))
    if (lost.length === 0) return []
    const labels = this.#labels ??= new KeptLabels(references)
    if (this.#labelRounds++ < LABEL_ROUNDS ? labels.add(lost) : labels.addAll()) {
      this.#withheld.text = labels.text(encoder.encode(this.#source))
      return null
    }
    const starts = lineStarts(bytes)
    return lost.map((use) => {
      const line = lineAt(starts, use.at)
      return { line, column: use.at - (starts[line - 1] ?? 0) }
    })
  }

  /** Without the breaks nothing was left to fix, as where only the break makes the line below it a bullet. */
  #retriesStrictly(): boolean {
    if (this.#guard !== 'without breaks') return false
    this.#withheld.rules.clear()
    this.#withheld.keys.clear()
    this.#guard = 'strict'
    return true
  }

  /** A break can show a separator row too. The next run tries it on the rewritten bullets, where each new row counts. */
  #leavesBreaks({ applied, findings }: RunResult): boolean {
    if (this.#guard === 'strict' || !applied.has('djot-plus-bullet') || !applied.has('thematic-break-spelling')) return false
    if ((counts(findings).get(SEPARATOR_ROW) ?? 0) <= (this.#baseline.get(SEPARATOR_ROW) ?? 0)) return false
    this.#withheld.rules.add('thematic-break-spelling')
    this.#guard = 'without breaks'
    return true
  }

  #addedSites(result: RunResult): Site[] {
    const allowPlusRefused = result.findings.some((finding) => finding.code === 'plus-refused')
      && equivalentPlusRewrite(this.#source, result.output, chosenOf(result))
    return addedSites(result.findings, result.output, this.#baseline, this.#originalSites, allowPlusRefused,
      this.#guard !== 'strict' && result.applied.has('djot-plus-bullet'))
  }

  /** Another attempt from the output would find nothing: a label it keeps is kept again. */
  #settled(result: RunResult): boolean {
    const { kept } = result
    if (kept === null || (kept.regions.length > 0 && result.applied.has('plus-attach'))) return false
    const marks = result.batches.reduce((moved, { map }) => movedMarks(moved, map), this.#withheld.marks)
    return candidates(encoder.encode(result.output), result.findings, this.#settings)
      .every((candidate) => !allowed(candidate, { keys: new Set(), rules: new Set(), marks, text: kept, only: undefined }, kept))
  }
}

/** The attempts that each leave out the edits the attempt before displaced; after them the last sound output stands. */
const DISPLACED_ROUNDS = 10

interface Attempt extends PassCounts {
  /** The findings of the source whose edits a later one displaced; the output is then the one before that later edit. */
  displaced: number[]
}

function attempt(source: string, options: LintOptions, original: readonly Diagnostic[], left: Marks): Attempt {
  const applied = new Map<string, number>()
  const batches: Batch[] = []
  let marks = left
  let output = source
  let findings = original
  let lost: number[] = []
  /** Whether nothing is left to do. */
  const step = (only?: string): boolean => {
    const result = new ClosedPass(output, options, findings, marks, only).run()
    if (result.index === null) return true
    lost = displaced(encoder.encode(result.output), result.index, [...batches, ...result.batches])
    if (lost.length > 0) return true
    const settled = result.settled || result.output === output
    batches.push(...result.batches)
    for (const { map } of result.batches) marks = movedMarks(marks, map)
    output = result.output
    findings = result.findings
    for (const [rule, count] of result.applied) applied.set(rule, (applied.get(rule) ?? 0) + count)
    return settled
  }
  // A plus fix rewrites a whole block, so it runs before the fixes that must keep the labels in it.
  if (findings.some((finding) => finding.code === 'plus-attach')) step('plus-attach')
  for (let pass = 0; pass < MAX_PASSES && lost.length === 0; pass++) if (step()) break
  return { output, applied, displaced: lost }
}

/** The source with every fix applied that verifies, pass after pass until a pass changes nothing. */
export function fixSource(source: string, options: LintOptions): FixResult {
  const settings: LintOptions = { ...fixOptions(options) }
  delete settings.includes
  const findings: readonly Diagnostic[] = lint(source, settings)
  const marks = new Set<number>()
  let result = attempt(source, options, findings, marks)
  for (let round = 1; round < DISPLACED_ROUNDS && result.displaced.length > 0; round++) {
    const before = marks.size
    for (const at of result.displaced) marks.add(at)
    if (marks.size === before) break
    result = attempt(source, options, findings, marks)
  }
  const { applied } = result
  // C2-B-165: a second U+FEFF is content, and without the first one it would be the mark.
  const output = applied.size > 0 ? result.output.replace(/^\uFEFF(?!\uFEFF)/, '') : result.output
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
  if (found.length === 0 || verified(bytes, found) === null) return null
  // The one edit alone must keep each reference, as `[**N**]` whose definition keeps its label.
  const before = readReferences(parse(bytes, { positions: true }), bytes)
  if (before.uses.length > 0) {
    const fixed = apply(bytes, found)
    if (lostUses(before, readReferences(parse(fixed, { positions: true }), fixed), [editMap(found)]).length > 0) return null
  }
  return found[0]!.plan.edits.map((edit) => ({ startOffset: edit.start, endOffset: edit.end, replacement: edit.text }))
}
