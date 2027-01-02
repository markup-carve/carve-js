// The parse diagnostic and transformed-root bookkeeping used by the public API.
import { pushReversed } from './arrays.ts'
import { type DocumentNode, forEachSlot, type Node, sourceNode } from './ast.ts'
import { type ParsedTree } from './ast-blocks.ts'
import { emptyMemo, NestedValues, readAttributeBlock } from './attributes.ts'
import { type Diagnostic, type Findings, locateFindings, placeOf, walkPlaces } from './diagnostics.ts'
import { claimedBy } from './extensions/claims.ts'
import { INCLUDE_CAUSES } from './include-tables.ts'
import { type Settings } from './options.ts'
import { utf8Length } from './positions.ts'
import type { ResolvedTree } from './api.ts'

/** A transformed root keeps its source position even when a host inserts or reorders other roots. */
export function transformedRootOwners(source: DocumentNode, view: DocumentNode): number[] {
  const indexes = new Map<string, number>()
  for (const [index, node] of source.children.entries()) {
    const pos = node.pos
    if (pos !== undefined) indexes.set(JSON.stringify([pos.file, pos.startOffset, pos.endOffset]), index)
  }
  const owners = view.children.map((node) => {
    const pos = node.pos
    return pos === undefined ? -1 : indexes.get(JSON.stringify([pos.file, pos.startOffset, pos.endOffset])) ?? -1
  })
  // Positions may be disabled. An unchanged root still has its exact JSON shape after the transform copied it.
  const unmatched = new Map<string, number[]>()
  const used = new Set(owners.filter((index) => index >= 0))
  for (const [index, node] of source.children.entries()) {
    if (used.has(index)) continue
    const key = JSON.stringify(node)
    const indexes = unmatched.get(key) ?? []
    indexes.push(index)
    unmatched.set(key, indexes)
  }
  for (const [index, node] of view.children.entries()) {
    if (owners[index] !== -1) continue
    const matched = unmatched.get(JSON.stringify(node))?.shift()
    if (matched !== undefined) { owners[index] = matched; used.add(matched) }
  }
  const missing = source.children.map((_, index) => index).filter((index) => !used.has(index))
  const unknown = owners.map((owner, index) => owner < 0 ? index : -1).filter((index) => index >= 0)
  // As many rebuilt roots as source roots without one: the host kept their order.
  if (missing.length === unknown.length) unknown.forEach((index, at) => { owners[index] = missing[at]! })
  return owners
}

/** The authored id part of one parsed attribute block, excluding quoted values that resemble an id. */
function idPartInBlock(raw: string, open: number, end: number, id: string): number {
  let quote = ''
  for (let at = open + 1; at < end - 1; at++) {
    const ch = raw[at]
    if (quote !== '') {
      if (ch === '\\') at++
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '#' && raw.slice(at + 1, at + 1 + id.length) === id
      && (raw[at - 1] === '{' || raw[at - 1] === ' ')
      && (raw[at + 1 + id.length] === '}' || raw[at + 1 + id.length] === ' ')) return at
  }
  return -1
}

/** Find the id in parsed attribute blocks, not an earlier marker-shaped piece of text. */
function authoredIdAt(raw: string, id: string, limit: number, leading: boolean): number {
  let found = -1
  // Overlapping probes can begin inside a quoted value. Only share exact failed bare spans.
  const nested = new NestedValues()
  for (let open = raw.indexOf('{'); open >= 0 && open < limit; open = raw.indexOf('{', open + 1)) {
    const end = readAttributeBlock(raw, open, limit, emptyMemo(nested), null)
    if (end < 0) continue
    const at = idPartInBlock(raw, open, end, id)
    if (at >= 0) {
      if (leading) return at
      found = at
    }
    open = end - 1
  }
  return found
}

function attributeLimit(raw: string, startLine: number, markupLine: number | undefined): number {
  if (markupLine === undefined || markupLine <= startLine) return raw.length
  let at = 0
  for (let remaining = markupLine - startLine; remaining > 0; remaining--) {
    const next = raw.indexOf('\n', at)
    if (next < 0) return raw.length
    at = next + 1
  }
  return at
}

function locateAuthoredId(entry: Diagnostic, node: Node, parsed: ParsedTree, source: Uint8Array): void {
  const id = node.attrs?.id
  const pos = node.pos
  if (id === undefined || pos === undefined) return
  const raw = new TextDecoder().decode(source.subarray(pos.startOffset, pos.endOffset))
  const marker = `#${id}`
  const markupLine = parsed.facts?.markupLine(sourceNode(node))
  const limit = attributeLimit(raw, pos.startLine, markupLine)
  const at = authoredIdAt(raw, id, limit, limit < raw.length)
  if (at < 0) return
  // C2-A-218: a metadata key is authored by the attribute line, so point at
  // its opening brace rather than the hash within it.
  const begin = node.type === 'frontmatter' && at > 0 && raw[at - 1] === '{' ? at - 1 : at
  const startOffset = pos.startOffset + utf8Length(raw.slice(0, begin))
  entry.range = { startOffset, endOffset: startOffset + utf8Length(marker) + (at - begin) }
}

/** C2-B-085: the definition marker follows any attached attribute lines. */
function footnoteMarkerRange(source: Uint8Array, start: number, limit: number): { startOffset: number, endOffset: number } {
  let marker = start
  while (marker + 1 < limit && (source[marker] !== 91 || source[marker + 1] !== 94)) {
    while (marker < limit && source[marker] !== 10) marker++
    marker++
  }
  if (marker + 1 >= limit) return { startOffset: start, endOffset: limit }
  for (let at = marker + 2; at + 1 < limit; at++) {
    if (source[at] === 92) { at++; continue }
    if (source[at] === 93 && source[at + 1] === 58) return { startOffset: marker, endOffset: at + 2 }
    if (source[at] === 10 || source[at] === 13) break
  }
  return { startOffset: marker, endOffset: limit }
}

/**
 * C2-W-138: a claim replaces its original div or code block, so a finding of the tree builder on that block is in no
 * tree. It is about the claimed node, or for a node that a transform of the host built itself, about the one with the
 * same source extent. A range that names a part of the opener stays.
 */
function locateOnClaims(document: DocumentNode, entries: readonly Diagnostic[], nodes: readonly (Node | null)[]): void {
  // One block can have several findings, and one file included twice gives two blocks with one extent.
  const orphaned = new Map<Node | string, Map<Node, Diagnostic[]>>()
  entries.forEach((entry, index) => {
    const node = nodes[index]
    if (entry.path !== '' || !node) return
    const key = claimedBy(node) ?? extentKey(node.pos?.file, node.pos)
    if (key === undefined) return
    const blocks = orphaned.get(key) ?? new Map<Node, Diagnostic[]>()
    blocks.set(node, [...(blocks.get(node) ?? []), entry])
    orphaned.set(key, blocks)
  })
  if (orphaned.size > 0) walkPlaces(document, (frame, ordinal) => {
    const { node } = frame
    if (node.type !== 'block_extension' || node.source === undefined) return
    const blocks = orphaned.get(node) ?? orphaned.get(sourceNode(node)) ?? orphaned.get(extentKey(frame.file, node.pos) ?? '')
    const [block, found] = blocks?.entries().next().value ?? []
    if (blocks === undefined || block === undefined || found === undefined) return
    blocks.delete(block)
    placeEntries(found, placeOf(frame, ordinal), node)
  })
}

function placeEntries(entries: readonly Diagnostic[], place: ReturnType<typeof placeOf>, { pos }: Node): void {
  for (const entry of entries) {
    entry.path = place.pointer
    if (pos !== undefined) entry.range ??= { startOffset: pos.startOffset, endOffset: pos.endOffset }
    if (place.file !== undefined) entry.file = place.file
    if (place.includedBy.length > 0) entry.includedBy = place.includedBy
  }
}

function extentKey(file: string | undefined, pos: { startOffset: number, endOffset: number } | undefined): string | undefined {
  return pos === undefined ? undefined : `${file ?? ''}:${pos.startOffset}:${pos.endOffset}`
}

/**
 * C2-A-172: the findings of the parse channel, each with its position: those the tree builder noted, in document
 * order, then those of resolution. The notes get their messages here, so a parse that asks for none writes none.
 */
export function parseDiagnostics(resolved: ResolvedTree, parsed: ParsedTree): Diagnostic[] {
  const found = resolved.resolution.findings
  const noted: Findings = { entries: [], nodes: [] }
  parsed.facts?.addFindings(noted)
  const findings = noted.entries.length === 0 ? found
    : { entries: [...noted.entries, ...found.entries], nodes: [...noted.nodes, ...found.nodes] }
  const diagnostics = locateFindings(resolved.document, findings)
  locateOnClaims(resolved.document, diagnostics.slice(0, noted.entries.length), noted.nodes)
  if (typeof parsed.source !== 'string') return diagnostics
  const top = new TextEncoder().encode(parsed.source)
  const files = new Map<string, Uint8Array>()
  diagnostics.forEach((entry, index) => {
    const source = entry.file === undefined ? top : fileBytes(parsed, entry.file, files)
    if (source === undefined) return
    const node = findings.nodes[index]
    const pos = node?.pos
    if (node === undefined || node === null || pos === undefined) return
    if (entry.code === 'duplicate-footnote-definition') {
      entry.range = footnoteMarkerRange(source, pos.startOffset, pos.endOffset)
      return
    }
    if (entry.code === 'duplicate-id') locateAuthoredId(entry, node, parsed, source)
  })
  return diagnostics
}

/** The bytes of an included file, which its findings are placed in. */
function fileBytes(parsed: ParsedTree, file: string, cache: Map<string, Uint8Array>): Uint8Array | undefined {
  const cached = cache.get(file)
  if (cached !== undefined) return cached
  const text = parsed.files?.get(file)
  if (text === undefined) return undefined
  const bytes = new TextEncoder().encode(text)
  cache.set(file, bytes)
  return bytes
}

const CAUSE_CODES: ReadonlySet<string> = new Set([...INCLUDE_CAUSES.values()].map((cause) => cause.code))

/** C2-T-024: the first `max` entries whose code is that of an include cause are kept, and the others counted. */
export function capIncludeDiagnostics(diagnostics: Diagnostic[], max: number): {
  diagnostics: Diagnostic[], suppressedDiagnostics: number
} {
  const retained: Diagnostic[] = []
  let suppressedDiagnostics = 0
  let kept = 0
  diagnostics.forEach((entry) => {
    if (CAUSE_CODES.has(entry.code) && kept++ >= max) suppressedDiagnostics++
    else retained.push(entry)
  })
  return { diagnostics: retained, suppressedDiagnostics }
}

/**
 * C2-H-204, C2-H-205: drops the allowed render losses, keeps the first `maxLosses` of the others and counts the rest.
 * Entries of the parse and lint channels are not counted.
 */
export function capLosses(diagnostics: Diagnostic[], settings: Pick<Settings, 'allowLosses' | 'maxLosses'>): {
  diagnostics: Diagnostic[], suppressedDiagnostics: number
} {
  const retained: Diagnostic[] = []
  let suppressedDiagnostics = 0
  let kept = 0
  diagnostics.forEach((entry) => {
    if (entry.channel !== 'render-loss') retained.push(entry)
    else if (settings.allowLosses.has(entry.code)) return
    else if (kept++ >= settings.maxLosses) suppressedDiagnostics++
    else retained.push(entry)
  })
  return { diagnostics: retained, suppressedDiagnostics }
}

/** The include cap of C2-T-024, then the loss settings of C2-H-204 and C2-H-205. */
export function capDiagnostics(diagnostics: Diagnostic[], settings: Settings): {
  diagnostics: Diagnostic[], suppressedDiagnostics: number
} {
  const included = capIncludeDiagnostics(diagnostics, settings.includes?.maxDiagnostics ?? 100)
  const losses = capLosses(included.diagnostics, settings)
  return { diagnostics: losses.diagnostics, suppressedDiagnostics: included.suppressedDiagnostics + losses.suppressedDiagnostics }
}

/** A text without an id and without nodes in its metadata. */
function isPlainText(node: Node): boolean {
  return node.type === 'text' && node.attrs === undefined && node.metadata === undefined
}

/** C2-X-055: how often each authored id occurs in one render view. */
export function viewIdCounts(document: DocumentNode): Map<string, number> {
  const counts = new Map<string, number>()
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const id = node.attrs?.id
    if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
    const children: Node[] = []
    forEachSlot(node, (nodes, step) => {
      if (step !== 'fallback') for (const child of nodes) if (!isPlainText(child)) children.push(child)
    }, undefined, document.extensions)
    pushReversed(pending, children)
  }
  return counts
}

/** An id the transform used once more than its input did, where that makes it a duplicate. */
export function addedDuplicate(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): string | undefined {
  for (const [id, count] of after) if (count > 1 && count > (before.get(id) ?? 0)) return id
  return undefined
}

function findingKey({ code, channel, message, path }: Diagnostic): string {
  return JSON.stringify([code, channel, message, path])
}

/**
 * Whether `entry`, a duplicate id of the render view, is about a node that `source` reports: C2-A-039 reports a node
 * once, also where a transform copies it to another place. A copy keeps the position of its node, which holds the id.
 */
function isCopiedDuplicate(entry: Diagnostic, source: readonly Diagnostic[]): boolean {
  if (entry.code !== 'duplicate-id') return false
  const { message, file, range } = entry
  return source.some((found) => found.code === entry.code && found.message === message && found.file === file &&
    (range === undefined || found.range === undefined ||
      (range.startOffset <= found.range.startOffset && found.range.endOffset <= range.endOffset)))
}

/** Preserve the source view's diagnostics when reporting a transformed render or diff. */
export function transformedDiagnostics(settings: Settings, sourceDiagnostics: Diagnostic[], failures: Diagnostic[],
  shiftDiagnostics: Diagnostic[], view: Diagnostic[]): Diagnostic[] {
  const sourceKeys = new Set(sourceDiagnostics.map(findingKey))
  const viewDiagnostics = view.filter((entry) => !sourceKeys.has(findingKey(entry)) &&
    !isCopiedDuplicate(entry, sourceDiagnostics))
  const diagnostics = [...sourceDiagnostics, ...failures, ...shiftDiagnostics, ...viewDiagnostics]
  if (settings.strictLosses) for (const entry of diagnostics) {
    if (entry.channel === 'render-loss') entry.severity = 'error'
  }
  return diagnostics
}
