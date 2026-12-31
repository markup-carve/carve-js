import { CarveError } from './error.ts'
import { required } from './required.ts'
import { forEachSlot, holdsNodeId, type DocumentNode, type Node,
  type CommentNode, type TableRowNode, type TextNode, type ReadonlyDocumentNode, treeForReader } from './ast.ts'
import { base64, byteOffsetMapper, sourceText } from './byte-source.ts'
import { encodeTree, treesEqual } from './ast-json.ts'
import { validateTree } from './ast-validate.ts'
import { AST_RESULTS } from './ast-tables.ts'
import { parseWithLayout } from './api.ts'
import { type Diagnostic } from './diagnostics.ts'
import { type ByteRange } from './byte-range.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { formatWithDiagnostics, type FormatOptions } from './format.ts'
import { type SourceLayout } from './layout.ts'
import { CarveLayoutError, validateLayout } from './layout-validate.ts'
import { sourceFingerprint, treeFingerprint } from './tree-patch.ts'
import { withoutUnpairedSurrogates } from './unicode.ts'
import { CarveWriteError, nodeAt, writeTree, writerHasLoss } from './write.ts'

export interface SourceSnapshot {
  readonly source: string | Uint8Array
  readonly tree: ReadonlyDocumentNode
  readonly layout: SourceLayout
}

/** The planner only reads the snapshot tree. */
type ReadSnapshot = Omit<SourceSnapshot, 'tree'> & { readonly tree: DocumentNode }

export interface SourceEdit extends ByteRange {
  replacement: string
}

export interface SourcePatch {
  version: 2
  sourceFingerprint: string
  sourceBytes: number
  targetTreeFingerprint: string
  edits: SourceEdit[]
}

export interface SourcePatchDiagnostic extends Partial<ByteRange> {
  code: Diagnostic['code']
  path: string
  message: string
}

export type SourcePatchResult =
  | { status: 'ready', patch: SourcePatch, diagnostics?: SourcePatchDiagnostic[] }
  | { status: 'unresolved', diagnostics: SourcePatchDiagnostic[] }

/** C2-T-068: the stable reason a version 2 source patch is refused; the message carries the detail. */
export type SourcePatchErrorReason = 'invalid-patch' | 'unsupported-version' | 'invalid-fingerprint' | 'stale-source'
  | 'out-of-bounds' | 'out-of-order-or-overlap' | 'ambiguous-insertion' | 'invalid-utf8-boundary'

export class CarveSourcePatchError extends CarveError {
  override readonly name = 'CarveSourcePatchError'
  readonly path: string
  readonly reason: SourcePatchErrorReason
  constructor(path: string, reason: SourcePatchErrorReason, detail: string) {
    super(`${path || '/'}: ${detail}`)
    this.path = path
    this.reason = reason
  }
}

const encoder = new TextEncoder()
const strictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const fingerprintPattern = /^sha256:[0-9a-f]{64}$/

function fail(path: string, detail: string, reason: SourcePatchErrorReason = 'invalid-patch'): never {
  throw new CarveSourcePatchError(path, reason, detail)
}

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

function checkPatch(patch: SourcePatch, bytes: Uint8Array): void {
  if (patch === null || typeof patch !== 'object') fail('', 'patch must be an object')
  if (patch.version !== 2) fail('/version', 'unsupported source patch version', 'unsupported-version')
  if (!isCount(patch.sourceBytes)) fail('/sourceBytes', 'invalid byte count')
  if (patch.sourceBytes !== bytes.length) fail('', 'stale source byte count', 'stale-source')
  if (!fingerprintPattern.test(patch.sourceFingerprint)) fail('/sourceFingerprint', 'invalid fingerprint', 'invalid-fingerprint')
  if (patch.sourceFingerprint !== sourceFingerprint(bytes)) fail('', 'stale source fingerprint', 'stale-source')
  if (!fingerprintPattern.test(patch.targetTreeFingerprint)) fail('/targetTreeFingerprint', 'invalid fingerprint', 'invalid-fingerprint')
  if (!Array.isArray(patch.edits)) fail('/edits', 'edits must be a list')
  const fields = ['version', 'sourceFingerprint', 'sourceBytes', 'targetTreeFingerprint', 'edits']
  for (const key of Object.keys(patch)) if (!fields.includes(key)) fail(`/${key}`, 'unknown patch field')
}

function sequenceWidth(first: number): number {
  if (first < 0x80) return 1
  if (first >= 0xc2 && first <= 0xdf) return 2
  if (first >= 0xe0 && first <= 0xef) return 3
  return first >= 0xf0 && first <= 0xf4 ? 4 : 1
}

function validSecond(first: number, second: number): boolean {
  if (second < 0x80 || second > 0xbf) return false
  if (first === 0xe0) return second >= 0xa0
  if (first === 0xed) return second <= 0x9f
  if (first === 0xf0) return second >= 0x90
  return first !== 0xf4 || second <= 0x8f
}

function unitWidth(bytes: Uint8Array, at: number): number {
  const width = sequenceWidth(required(bytes[at]))
  if (width === 1 || !validSecond(required(bytes[at]), bytes[at + 1] ?? 0)) return 1
  let consumed = 2
  while (consumed < width) {
    const next = bytes[at + consumed]
    if (next === undefined || next < 0x80 || next > 0xbf) break
    consumed++
  }
  return consumed
}

/** A UTF-8 boundary cannot split either a valid character or a replacement unit. */
function boundaries(bytes: Uint8Array): Uint8Array {
  const allowed = new Uint8Array(bytes.length + 1)
  allowed[0] = 1
  for (let at = 0; at < bytes.length;) {
    at += unitWidth(bytes, at)
    allowed[at] = 1
  }
  return allowed
}

function checkEditShape(edit: SourceEdit, path: string, length: number, allowed: Uint8Array): void {
  if (edit === null || typeof edit !== 'object') fail(path, 'edit must be an object')
  for (const key of Object.keys(edit)) {
    if (!['startOffset', 'endOffset', 'replacement'].includes(key)) fail(`${path}/${key}`, 'unknown edit field')
  }
  if (!isCount(edit.startOffset)) fail(`${path}/startOffset`, 'invalid start', 'out-of-bounds')
  if (!isCount(edit.endOffset)) fail(`${path}/endOffset`, 'invalid end', 'out-of-bounds')
  if (edit.endOffset < edit.startOffset || edit.endOffset > length) fail(`${path}/endOffset`, 'invalid end', 'out-of-bounds')
  if (typeof edit.replacement !== 'string' || strictDecoder.decode(encoder.encode(edit.replacement)) !== edit.replacement) {
    fail(`${path}/replacement`, 'invalid UTF-8 replacement')
  }
  if (allowed[edit.startOffset] !== 1) fail(`${path}/startOffset`, 'invalid UTF-8 boundary', 'invalid-utf8-boundary')
  if (allowed[edit.endOffset] !== 1) fail(`${path}/endOffset`, 'invalid UTF-8 boundary', 'invalid-utf8-boundary')
}

function checkedEdits(patch: SourcePatch, bytes: Uint8Array): void {
  const allowed = boundaries(bytes)
  let end = 0
  let insertion = false
  for (let index = 0; index < patch.edits.length; index++) {
    const edit = patch.edits[index]
    const path = `/edits/${index}`
    if (edit === undefined) fail(path, 'edit must be an object')
    checkEditShape(edit, path, bytes.length, allowed)
    if (edit.startOffset < end) fail(`${path}/startOffset`, 'edits overlap or are out of order', 'out-of-order-or-overlap')
    if (insertion && edit.startOffset === end && edit.startOffset === edit.endOffset) {
      fail(`${path}/startOffset`, 'ambiguous insertion order', 'ambiguous-insertion')
    }
    end = edit.endOffset
    insertion = edit.startOffset === edit.endOffset
  }
}

/** Apply one version 2 patch without changing the source or returning partial output. */
export function applySourcePatch(source: string, patch: SourcePatch): string
export function applySourcePatch(source: Uint8Array, patch: SourcePatch): Uint8Array
export function applySourcePatch(source: string | Uint8Array, patch: SourcePatch): string | Uint8Array {
  const bytes = typeof source === 'string' ? encoder.encode(source) : source
  checkPatch(patch, bytes)
  checkedEdits(patch, bytes)
  const parts: Uint8Array[] = []
  let cursor = 0
  let length = 0
  for (const edit of patch.edits) {
    const before = bytes.subarray(cursor, edit.startOffset)
    const inserted = encoder.encode(edit.replacement)
    parts.push(before, inserted)
    length += before.length + inserted.length
    cursor = edit.endOffset
  }
  parts.push(bytes.subarray(cursor))
  length += bytes.length - cursor
  const output = new Uint8Array(length)
  let at = 0
  for (const part of parts) { output.set(part, at); at += part.length }
  return typeof source === 'string' ? strictDecoder.decode(output) : output
}

function patchFor(source: string | Uint8Array, target: DocumentNode, edits: SourceEdit[]): SourcePatch {
  const sourceBytes = typeof source === 'string' ? encoder.encode(source).length : source.length
  return { version: 2, sourceFingerprint: sourceFingerprint(source), sourceBytes,
    targetTreeFingerprint: treeFingerprint(target), edits }
}

function narrow(before: Uint8Array, after: Uint8Array, startOffset: number): SourceEdit | null {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head &&
    before[before.length - tail - 1] === after[after.length - tail - 1]) tail++
  if (head === before.length && head === after.length) return null
  const aBoundaries = boundaries(before)
  const bBoundaries = boundaries(after)
  while (head > 0 && (aBoundaries[head] !== 1 || bBoundaries[head] !== 1)) head--
  while (tail > 0 && (aBoundaries[before.length - tail] !== 1 || bBoundaries[after.length - tail] !== 1)) tail--
  return { startOffset: startOffset + head, endOffset: startOffset + before.length - tail,
    replacement: strictDecoder.decode(after.subarray(head, after.length - tail)) }
}

function uniqueLinePositions(lines: readonly string[]): Map<string, number> {
  const found = new Map<string, number>()
  lines.forEach((line, at) => { found.set(line, found.has(line) ? -1 : at) })
  return found
}

function appendLineGap(edits: SourceEdit[], oldLines: readonly string[], newLines: readonly string[],
  oldStart: number, oldEnd: number, newStart: number, newEnd: number, startOffset: number): void {
  if (oldEnd - oldStart !== newEnd - newStart) {
    const edit = narrow(encoder.encode(oldLines.slice(oldStart, oldEnd).join('')),
      encoder.encode(newLines.slice(newStart, newEnd).join('')), startOffset)
    if (edit !== null) edits.push(edit)
    return
  }
  let offset = startOffset
  for (let at = 0; at < oldEnd - oldStart; at++) {
    const old = encoder.encode(required(oldLines[oldStart + at]))
    const next = encoder.encode(required(newLines[newStart + at]))
    const edit = narrow(old, next, offset)
    if (edit !== null) edits.push(edit)
    offset += old.length
  }
}

/** Use unique unchanged lines as anchors across added or removed lines. */
function lineEdits(before: string, after: string): SourceEdit[] {
  if (before === after) return []
  const oldLines = before.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const newLines = after.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const oldLocations = uniqueLinePositions(oldLines)
  const newLocations = uniqueLinePositions(newLines)
  const offsets = [0]
  for (const line of oldLines) offsets.push(required(offsets[offsets.length - 1]) + encoder.encode(line).length)
  const edits: SourceEdit[] = []
  let oldStart = 0
  let newStart = 0
  oldLines.forEach((line, at) => {
    const matched = newLocations.get(line)
    if (oldLocations.get(line) !== at || matched === undefined || matched < newStart) return
    appendLineGap(edits, oldLines, newLines, oldStart, at, newStart, matched, required(offsets[oldStart]))
    oldStart = at + 1
    newStart = matched + 1
  })
  appendLineGap(edits, oldLines, newLines, oldStart, oldLines.length, newStart, newLines.length, required(offsets[oldStart]))
  return edits
}

function lineIsland(bytes: Uint8Array, start: number, end: number): [number, number] {
  let first = start
  while (first > 0 && bytes[first - 1] !== 0x0a) first--
  if (first === 0 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) first = 3
  let last = end
  while (last < bytes.length && bytes[last] !== 0x0a) last++
  if (last < bytes.length) last++
  return [first, last]
}

function islandEnding(bytes: Uint8Array, first: number, last: number): string {
  for (let at = first; at < last; at++) {
    if (bytes[at] === 0x0a) return at > first && bytes[at - 1] === 0x0d ? '\r\n' : '\n'
  }
  return ''
}

function patchDiagnostics(diagnostics: readonly Diagnostic[]): SourcePatchDiagnostic[] {
  return diagnostics.map((entry) => ({ code: entry.code,
    path: entry.path ?? '', message: entry.message,
    ...(entry.range === undefined ? {} : { startOffset: entry.range.startOffset, endOffset: entry.range.endOffset }) }))
}

function unresolved(diagnostics: readonly Diagnostic[]): SourcePatchResult {
  return { status: 'unresolved', diagnostics: patchDiagnostics(diagnostics) }
}

function checkSnapshot(snapshot: ReadSnapshot, extensions: readonly ExtensionDefinition[]): DocumentNode {
  validateTree(snapshot.tree, undefined, undefined, extensions)
  validateLayout(snapshot.layout)
  const expectedSource = snapshot.layout.encoding === 'base64' && snapshot.source instanceof Uint8Array
    ? base64(snapshot.source) : withoutUnpairedSurrogates(sourceText(snapshot.source).text)
  if (snapshot.layout.source !== expectedSource) {
    throw new CarveLayoutError('/source', 'tree-mismatch', 'does not describe the snapshot source')
  }
  const parsed = parseWithLayout(snapshot.source, { extensions })
  if (!treesEqual(parsed.tree, identityFree(snapshot.tree)) ||
    JSON.stringify(parsed.layout) !== JSON.stringify(snapshot.layout)) {
    throw new CarveLayoutError('', 'tree-mismatch', 'does not describe the snapshot tree and source')
  }
  return parsed.tree
}

function dropIdentity(node: Node): void {
  delete node.id
  forEachSlot(node, (children) => { for (const child of children) dropIdentity(child) })
}

/** Host ids may be added after parsing, but no other snapshot field may change. */
function identityFree(document: DocumentNode): DocumentNode {
  const copy = structuredClone(document)
  dropIdentity(copy)
  return copy
}

function sameWithoutIdentity(base: Node, actual: Node): boolean {
  const left = structuredClone(base)
  const right = structuredClone(actual)
  dropIdentity(left)
  dropIdentity(right)
  return treesEqual(left, right)
}

function comparisonKey(node: Node): string {
  const copy = structuredClone(node)
  dropIdentity(copy)
  const strip = (current: Node): void => {
    Reflect.deleteProperty(current, 'pos')
    Reflect.deleteProperty(current, 'segments')
    Reflect.deleteProperty(current, 'srcByteLength')
    for (const result of AST_RESULTS.get(current.type) ?? []) {
      if (result.when === undefined || result.when === 'reference use' && 'key' in current) {
        Reflect.deleteProperty(current, result.field)
      }
    }
    forEachSlot(current, (children) => { for (const child of children) strip(child) })
  }
  strip(copy)
  return encodeTree(copy)
}

function uniquePositions(nodes: readonly Node[]): Map<string, number> {
  const positions = new Map<string, number>()
  nodes.forEach((node, at) => {
    const key = comparisonKey(node)
    positions.set(key, positions.has(key) ? -1 : at)
  })
  return positions
}

function carrySlots(base: readonly Node[], actual: readonly Node[]): void {
  const basePositions = uniquePositions(base)
  const actualPositions = uniquePositions(actual)
  const usedBase = new Set<number>()
  const usedActual = new Set<number>()
  base.forEach((node, at) => {
    const key = comparisonKey(node)
    const matched = actualPositions.get(key)
    if (basePositions.get(key) !== at || matched === undefined || matched < 0) return
    carryNode(node, required(actual[matched]))
    usedBase.add(at)
    usedActual.add(matched)
  })
  if (base.length === actual.length) {
    const unmatchedBase = base.flatMap((_, at) => usedBase.has(at) ? [] : [at])
    const unmatchedActual = actual.flatMap((_, at) => usedActual.has(at) ? [] : [at])
    if (unmatchedBase.length === 1 && unmatchedActual.length === 1) {
      carryNode(required(base[unmatchedBase[0]!]), required(actual[unmatchedActual[0]!]))
      return
    }
  }
  if (base.length === actual.length) {
    base.forEach((node, at) => {
      if (!usedBase.has(at) && !usedActual.has(at)) carryNode(node, required(actual[at]))
    })
    return
  }
  let head = 0
  while (head < base.length && head < actual.length && sameWithoutIdentity(required(base[head]), required(actual[head]))) {
    if (!usedBase.has(head) && !usedActual.has(head)) carryNode(required(base[head]), required(actual[head]))
    head++
  }
  let tail = 0
  while (tail < base.length - head && tail < actual.length - head &&
    sameWithoutIdentity(required(base[base.length - 1 - tail]), required(actual[actual.length - 1 - tail]))) {
    const baseAt = base.length - 1 - tail
    const actualAt = actual.length - 1 - tail
    if (!usedBase.has(baseAt) && !usedActual.has(actualAt)) carryNode(required(base[baseAt]), required(actual[actualAt]))
    tail++
  }
}

function carryNode(base: Node, actual: Node): void {
  if (base.type !== actual.type) return
  if (base.id !== undefined) actual.id = base.id
  const slots = new Map<string, readonly Node[]>()
  forEachSlot(actual, (children, step) => { slots.set(step, children) })
  forEachSlot(base, (children, step) => {
    const changed = slots.get(step)
    if (changed !== undefined) carrySlots(children, changed)
  })
}

/** C2-A-227: carry identities only through a matched parent and one-to-one child slots. */
function carriedTree(snapshot: DocumentNode, actual: DocumentNode): DocumentNode {
  if (!holdsNodeId(snapshot)) return actual
  const copy = structuredClone(actual)
  carryNode(snapshot, copy)
  return copy
}

type Island = 'text' | 'table_row' | 'block'

type TablePart = TextNode | TableRowNode

interface ContinuedRow extends ByteRange {
  comments: (ByteRange & { node: CommentNode })[]
}

function keepComment(row: ContinuedRow, node: CommentNode, bytes: Uint8Array): void {
  const comment = node.pos
  if (!comment || comment.startOffset < row.startOffset) return
  // Include inline spacing or the line ending and container prefix of a standalone comment.
  let start = comment.startOffset
  while (start > row.startOffset && [32, 9, 62].includes(required(bytes[start - 1]))) start--
  if (start > row.startOffset && bytes[start - 1] === 10) {
    start--
    if (start > row.startOffset && bytes[start - 1] === 13) start--
  }
  row.comments.push({ node, startOffset: start, endOffset: comment.endOffset })
}

function continuedRows(tree: DocumentNode, layout: SourceLayout, source?: string | Uint8Array): Map<Node, ContinuedRow> {
  const original = layout.encoding === 'base64' && source instanceof Uint8Array ? byteOffsetMapper(sourceText(source)) : null
  const ranges = new Map<Node, ContinuedRow>()
  for (const entry of layout.nodes) {
    if (!entry.continuationLines) continue
    const row = nodeAt(tree, entry.path)
    if (row?.type !== 'table_row') continue
    const range = { ...entry, comments: [] }
    if (original && !row.pos) {
      range.startOffset = original(range.startOffset)
      range.endOffset = original(range.endOffset)
    }
    ranges.set(row, range)
  }
  return ranges
}

/** Exclude trailing siblings already copied outside the source row. */
function rowComments(source: ContinuedRow | undefined, target: ContinuedRow | undefined): ContinuedRow['comments'] {
  if (!source || !target) return []
  let count = target.comments.length
  for (let i = source.comments.length - 1; i >= 0; i--) {
    const comment = required(source.comments[i])
    const next = target.comments[count - 1]
    if (comment.endOffset <= source.endOffset || !next || !treesEqual(comment.node, next.node)) break
    count--
  }
  return target.comments.slice(0, count)
}

/** A span mark in another row can change the computed size of an unchanged cell. */
function authoredRow(row: TableRowNode): TableRowNode {
  return { ...row, children: row.children.map(({ rowspan, colspan, ...cell }) => cell) }
}

function partRange(node: TablePart, continued?: Map<Node, ContinuedRow>): ByteRange | undefined {
  if (node.segments?.length) return undefined
  return node.pos ?? continued?.get(node)
}

function samePart(before: TablePart, after: TablePart): boolean {
  if (before.type === 'text') return after.type === 'text' && before.value === after.value
  return after.type === 'table_row' && treesEqual(authoredRow(before), authoredRow(after))
}

/** Only descend to text within rows. Source positions come from the verified parse. */
function tableParts(root: Node, island: Exclude<Island, 'block'>,
  continued?: Map<Node, ContinuedRow>, bytes?: Uint8Array, written = false): TablePart[] {
  const parts: TablePart[] = []
  let current: ContinuedRow | undefined
  function visit(node: Node, inRow: boolean): void {
    if (current && node.type === 'comment' && bytes) keepComment(current, node, bytes)
    else current = undefined
    const row = inRow || node.type === 'table_row'
    if (row && node.type === island) {
      current = continued?.get(node)
      if (current) current.comments = []
      else if (written && continued && node.pos) {
        current = { ...node.pos, comments: [] }
        continued.set(node, current)
      }
      parts.push(node)
      return
    }
    forEachSlot(node, (children) => {
      for (const child of children) visit(child, row)
    })
  }
  visit(root, false)
  return parts
}

/** One planner owns the source bytes and layout index for every changed block. */
class SourcePlanner {
  private readonly continued: Map<Node, ContinuedRow>
  private readonly plans = new Map<number, SourceEdit[]>()
  private readonly retained = new Set<number>()
  private readonly parsed: DocumentNode
  private readonly bytes: Uint8Array
  private readonly ranges: Map<string, { startOffset: number, endOffset: number }>
  private readonly snapshot: ReadSnapshot
  private readonly target: DocumentNode
  private readonly extensions: readonly ExtensionDefinition[]

  constructor(snapshot: ReadSnapshot, parsed: DocumentNode, target: DocumentNode, extensions: readonly ExtensionDefinition[]) {
    this.continued = continuedRows(parsed, snapshot.layout, snapshot.source)
    this.parsed = parsed
    this.snapshot = snapshot
    this.target = target
    this.extensions = extensions
    this.bytes = typeof snapshot.source === 'string' ? encoder.encode(snapshot.source) : snapshot.source
    this.ranges = new Map(snapshot.layout.nodes.map((entry) => [entry.path, entry]))
  }

  private tableEdits(index: number, island: Exclude<Island, 'block'>): SourceEdit[] | null {
    const before = tableParts(required(this.parsed.children[index]), island,
      island === 'table_row' ? this.continued : undefined, this.bytes)
    if (before.length === 0) return null
    const { written, continued, target } = this.targetParts(index, island)
    if (before.length !== target.length) return null
    const edits: SourceEdit[] = []
    let end = 0
    for (const [at, node] of before.entries()) {
      const next = required(target[at])
      if (samePart(node, next)) continue
      const pos = partRange(node, this.continued)
      if (!pos || pos.startOffset < end) return null
      const changes = this.partEdits(node, pos, next, written, continued)
      if (!changes) return null
      for (const edit of changes) edits.push(edit)
      end = pos.endOffset
    }
    return edits.length ? edits : null
  }

  private targetParts(index: number, island: Exclude<Island, 'block'>): {
    written: Uint8Array | null, continued: Map<Node, ContinuedRow> | null, target: TablePart[]
  } {
    if (island === 'text') {
      return { written: null, continued: null, target: tableParts(required(this.target.children[index]), island) }
    }
    const written = encoder.encode(this.writtenBlock(index))
    const { tree, layout } = parseWithLayout(written, { extensions: this.extensions })
    const continued = continuedRows(tree, layout)
    return { written, continued, target: tableParts(tree, island, continued, written, true) }
  }

  private partEdits(before: TablePart, source: ByteRange, node: TablePart,
    written: Uint8Array | null, continued: Map<Node, ContinuedRow> | null): SourceEdit[] | null {
    if (node.type === 'text') {
      const edit = narrow(this.bytes.subarray(source.startOffset, source.endOffset), encoder.encode(node.value), source.startOffset)
      return edit ? [edit] : []
    }
    if (!written || !continued) return null
    const pos = partRange(node, continued)
    if (!pos) return null
    const row = this.continued.get(before)
    const original = row?.comments.filter(comment => comment.endOffset <= source.endOffset) ?? []
    const comments = rowComments(row, continued.get(node))
    const edits: SourceEdit[] = []
    let from = source.startOffset
    let to = pos.startOffset
    let end = pos.endOffset
    // Written comments can follow the row or precede a final continuation. Leave matching
    // source slices outside edits so even malformed UTF-8 never enters a replacement string.
    for (const [index, comment] of original.entries()) {
      const next = comments[index]
      if (!next) break
      end = Math.max(end, next.endOffset)
      if (!treesEqual(comment.node, next.node)) continue
      const edit = narrow(this.bytes.subarray(from, comment.startOffset), written.subarray(to, next.startOffset), from)
      if (edit) edits.push(edit)
      from = comment.endOffset
      to = next.endOffset
    }
    const tail = narrow(this.bytes.subarray(from, source.endOffset), written.subarray(to, end), from)
    if (tail) edits.push(tail)
    return edits
  }

  private blockEdit(index: number): SourceEdit | null {
    const [first, last] = this.range(index)
    const ending = islandEnding(this.bytes, first, last)
    const replacement = this.writtenBlock(index, ending)
    return narrow(this.bytes.subarray(first, last), encoder.encode(replacement), first)
  }

  private same(baseIndex: number, targetIndex: number): boolean {
    return treesEqual(identityFree({ ...this.snapshot.tree, children: [required(this.snapshot.tree.children[baseIndex])] }),
      identityFree({ ...this.target, children: [required(this.target.children[targetIndex])] }))
  }

  private range(index: number): [number, number] {
    const path = `/children/${index}`
    const entry = this.ranges.get(path)
    if (entry === undefined) throw new CarveLayoutError(path, 'tree-mismatch', 'has no source range')
    return lineIsland(this.bytes, entry.startOffset, entry.endOffset)
  }

  private writtenBlock(index: number, ending = this.snapshot.layout.lineEndings === 'crlf' ? '\r\n' : '\n'): string {
    const isolated: DocumentNode = { ...this.target, children: [required(this.target.children[index])] }
    delete isolated.srcByteLength
    delete isolated.pos
    const written = writeTree(isolated, { extensions: this.extensions }, true)
    // The other blocks can use what the document declares.
    const losses = written.diagnostics.filter(({ path }) => path !== '/extensions')
    if (writerHasLoss(losses)) throw new CarveWriteError(losses)
    return ending === '\r\n' ? written.source.replaceAll('\n', '\r\n')
      : ending === '' ? written.source.replace(/\n$/, '') : written.source
  }

  private insertion(gap: number, before: number): SourceEdit[] {
    const offset = gap < before ? this.range(gap)[0] : this.bytes.length
    const separator = this.snapshot.layout.lineEndings === 'crlf' ? '\r\n' : '\n'
    const block = this.writtenBlock(gap)
    const needsBreak = this.bytes.length > 0 && this.bytes[this.bytes.length - 1] !== 0x0a
    const replacement = gap < before ? block + separator : before === 0 ? block
      : (needsBreak ? separator + separator : separator) + block
    return [{ startOffset: offset, endOffset: offset, replacement }]
  }

  private deletion(gap: number, before: number): SourceEdit[] {
    const [start, end] = this.range(gap)
    const first = gap === before - 1 && gap > 0 ? this.range(gap - 1)[1] : start
    const last = gap < before - 1 ? this.range(gap + 1)[0] : end
    return [{ startOffset: first, endOffset: last, replacement: '' }]
  }

  private singleStructuralEdit(): SourceEdit[] | null {
    const before = this.snapshot.tree.children.length
    const after = this.target.children.length
    if (Math.abs(before - after) !== 1) return null
    let gap = 0
    while (gap < Math.min(before, after) && this.same(gap, gap)) gap++
    for (let at = gap; at < Math.min(before, after); at++) {
      if (!this.same(at + Number(before > after), at + Number(after > before))) return null
    }
    return after > before ? this.insertion(gap, before) : this.deletion(gap, before)
  }

  /** A retry expands only the blocks that did not read back in document context. */
  retainMatches(actual: DocumentNode): void {
    if (actual.children.length !== this.target.children.length) return
    for (const index of this.plans.keys()) {
      if (treesEqual(required(actual.children[index]), required(this.target.children[index]))) this.retained.add(index)
    }
  }

  private partsFor(index: number, island: Island): SourceEdit[] | null {
    if (this.retained.has(index)) return required(this.plans.get(index))
    if (island === 'block') return null
    const parts = this.tableEdits(index, island) ?? (island === 'text' ? this.tableEdits(index, 'table_row') : null)
    if (parts === null) this.plans.delete(index)
    else this.plans.set(index, parts)
    return parts
  }

  usedTable = false

  edits(island: Island): SourceEdit[] | null {
    this.usedTable = false
    if (this.snapshot.tree.children.length !== this.target.children.length) return this.singleStructuralEdit()
    const edits: SourceEdit[] = []
    for (let index = 0; index < this.target.children.length; index++) {
      if (this.same(index, index)) continue
      const parts = this.partsFor(index, island)
      if (parts !== null) {
        this.usedTable = true
        parts.forEach((part) => { edits.push(part) })
        continue
      }
      const edit = this.blockEdit(index)
      if (edit !== null) edits.push(edit)
    }
    return edits
  }
}

/** Plan a source edit only after the complete candidate reads back as the target. */
export function createSourcePatch(input: SourceSnapshot, targetTree: DocumentNode,
  options: { extensions?: readonly ExtensionDefinition[] } = {}): SourcePatchResult {
  const snapshot: ReadSnapshot = { ...input, tree: treeForReader(input.tree) }
  const extensions = options.extensions ?? []
  const parsed = checkSnapshot(snapshot, extensions)
  validateTree(targetTree, undefined, undefined, extensions)
  if (treesEqual(snapshot.tree, targetTree)) {
    return { status: 'ready', patch: patchFor(snapshot.source, targetTree, []) }
  }
  const planner = new SourcePlanner(snapshot, parsed, targetTree, extensions)
  for (const island of ['text', 'table_row', 'block'] as const) {
    let edits: SourceEdit[] | null
    try { edits = planner.edits(island) }
    catch (error) { if (error instanceof CarveWriteError) return unresolved(error.diagnostics); throw error }
    if (edits === null) return { status: 'unresolved', diagnostics: [
      { code: 'writer-refused', path: '', message: 'the changed blocks have no safe source islands' },
    ] }
    const patch = patchFor(snapshot.source, targetTree, edits)
    const applied = typeof snapshot.source === 'string' ? applySourcePatch(snapshot.source, patch)
      : applySourcePatch(snapshot.source, patch)
    const actual = carriedTree(snapshot.tree, parseWithLayout(applied, { extensions }).tree)
    if (treesEqual(actual, targetTree)) {
      return { status: 'ready', patch }
    }
    if (!planner.usedTable) break
    planner.retainMatches(actual)
  }
  return { status: 'unresolved', diagnostics: [
    { code: 'writer-refused', path: '', message: 'source edit does not read back as the target tree' },
  ] }
}

/** Return the formatter's exact bytes as a source patch, or its writer losses. */
export function formatSourcePatch(source: string | Uint8Array, options?: FormatOptions): SourcePatchResult {
  const decoded = sourceText(source)
  let formatted: ReturnType<typeof formatWithDiagnostics>
  try { formatted = formatWithDiagnostics(decoded.text, options) }
  catch (error) { if (error instanceof CarveWriteError) return unresolved(error.diagnostics); throw error }
  if (writerHasLoss(formatted.diagnostics)) return unresolved(formatted.diagnostics)
  const target = parseWithLayout(formatted.source, options?.extensions === undefined ? undefined : { extensions: options.extensions }).tree
  const edits = typeof source === 'string' || decoded.bytes === null ? lineEdits(decoded.text, formatted.source)
    : [narrow(source, encoder.encode(formatted.source), 0)].filter((edit): edit is SourceEdit => edit !== null)
  return { status: 'ready', patch: patchFor(source, target, edits),
    diagnostics: patchDiagnostics(formatted.diagnostics) }
}
