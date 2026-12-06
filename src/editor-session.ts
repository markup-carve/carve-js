import type { DocumentNode } from './ast.ts'
import type { ParseOptions } from './options.ts'
import { parse } from './api.ts'
import { utf8Length } from './positions.ts'
import { NODE_TABLE } from './ast-validate.ts'
import { validateTree } from './ast-validate.ts'
import { nodeAtPointer } from './annotation-text.ts'

const INLINE_TYPES: ReadonlySet<string> = new Set(NODE_TABLE.INLINES)

type AstJsonDocument = DocumentNode
type AstJsonBlock = DocumentNode['children'][number]
export interface NodeIdentitySidecar { version: 1; session: string; nodes: { id: string; path: string }[] }
type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T
// A structured clone of a snapshot tree is a new, mutable document.
declare global {
  function structuredClone(value: DeepReadonly<AstJsonDocument>): AstJsonDocument
}
const astNodePaths = (ast: DocumentNode): string[] => {
  const paths: string[] = []
  const visit = (value: unknown, path: string): void => {
    if (!value || typeof value !== 'object') return
    if ('type' in value && typeof value.type === 'string') paths.push(path)
    for (const [key, child] of Object.entries(value)) {
      if (key === 'pos' || key === 'segments') continue
      if (Array.isArray(child)) child.forEach((item, index) => visit(item, `${path}/${key}/${index}`))
      else if (child && typeof child === 'object') visit(child, `${path}/${key}`)
    }
  }
  visit(ast, '')
  return paths
}
const nodeIdentityForPaths = (paths: readonly string[], session: string, ids: ReadonlyMap<string, string>): NodeIdentitySidecar => ({
  version: 1, session, nodes: paths.map(path => ({ id: ids.get(path)!, path })),
})

export interface EditorRange { readonly start: number; readonly end: number }
export interface EditorToken extends EditorRange {
  readonly role: 'block-marker' | 'open-marker' | 'close-marker' | 'destination' | 'attribute'
    | 'fence-open' | 'fence-close' | 'table-marker'
}
export interface EditorMappedNode extends EditorRange {
  readonly path: string
  readonly type?: string
  readonly tokens: readonly EditorToken[]
}
export interface EditorChange { from: number; to: number; insert: string }
export interface EditorSnapshot {
  readonly parsedSourceBytes: number
  readonly reusedPreviousTree: boolean
  readonly revision: number
  readonly source: string
  readonly ast: DeepReadonly<AstJsonDocument>
  /** Document-space UTF-16 ranges, ready for browser and CodeMirror APIs. */
  readonly nodes: readonly EditorMappedNode[]
  readonly identity: DeepReadonly<NodeIdentitySidecar>
}
export interface EditorUpdate extends EditorSnapshot { readonly changedPaths: readonly string[] }
type InternalEditorSnapshot = Omit<EditorSnapshot, 'ast' | 'identity'> & {
  readonly ast: AstJsonDocument
  readonly identity: NodeIdentitySidecar
}
type MappedNodeDraft = EditorMappedNode & { tokens: EditorToken[] }
export interface EditorSession {
  snapshot(): EditorSnapshot
  update(changes: readonly EditorChange[]): EditorUpdate
}

export class EditorChangeError extends RangeError {
  constructor(message: string) { super(message); this.name = 'EditorChangeError' }
}

type Positioned = { type?: unknown; attrs?: unknown; pos?: { startOffset?: unknown; endOffset?: unknown } }

function byteToUtf16(source: string): Uint32Array {
  const result = new Uint32Array(utf8Length(source) + 1)
  let byte = 0
  for (let at = 0; at < source.length;) {
    const point = String.fromCodePoint(source.codePointAt(at)!)
    const length = utf8Length(point)
    result.fill(at, byte, byte + length)
    byte += length
    at += point.length
  }
  result[byte] = source.length
  return result
}

function collectMappedNodes(value: unknown, path: string, offsets: Uint32Array,
  result: MappedNodeDraft[], hasAttrs: Set<string>): void {
  if (!value || typeof value !== 'object') return
  const node = value as Positioned
  const start = node.pos?.startOffset
  const end = node.pos?.endOffset
  if (typeof start === 'number' && typeof end === 'number' && offsets[start] !== undefined && offsets[end] !== undefined) {
    result.push({ path, start: offsets[start], end: offsets[end],
      ...(typeof node.type === 'string' ? { type: node.type } : {}), tokens: [] })
    if (node.attrs && typeof node.attrs === 'object') hasAttrs.add(path)
  }
  if (Array.isArray(value)) value.forEach((child, index) => collectMappedNodes(child, `${path}/${index}`, offsets, result, hasAttrs))
  else for (const [key, child] of Object.entries(value)) {
    if (key !== 'pos') collectMappedNodes(child, `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`, offsets, result, hasAttrs)
  }
}

function linkLabels(nodes: readonly EditorMappedNode[], byPath: ReadonlyMap<string, EditorMappedNode>): Map<string, EditorRange> {
  const labels = new Map<string, EditorRange>()
  for (const node of nodes) {
    const split = node.path.lastIndexOf('/children/')
    if (split < 0 || byPath.get(node.path.slice(0, split))?.type !== 'link') continue
    const link = node.path.slice(0, split)
    const previous = labels.get(link)
    labels.set(link, previous
      ? { start: Math.min(previous.start, node.start), end: Math.max(previous.end, node.end) }
      : { start: node.start, end: node.end })
  }
  return labels
}

function rowCells(nodes: readonly EditorMappedNode[]): Map<string, EditorRange[]> {
  const cellsByRow = new Map<string, EditorRange[]>()
  for (const node of nodes) {
    if (node.type !== 'table_cell') continue
    const row = node.path.slice(0, node.path.lastIndexOf('/children/'))
    const cells = cellsByRow.get(row)
    if (cells) cells.push(node)
    else cellsByRow.set(row, [node])
  }
  return cellsByRow
}

type TokenRole = EditorToken['role']
function addToken(tokens: EditorToken[], role: TokenRole, start: number, end: number): void {
  if (end > start) tokens.push({ role, start, end })
}

interface MappingContext {
  source: string
  lineStarts: Int32Array
  hasAttrs: ReadonlySet<string>
  byPath: ReadonlyMap<string, EditorMappedNode>
  labelByLink: ReadonlyMap<string, EditorRange>
  cellsByRow: ReadonlyMap<string, EditorRange[]>
}

function attributePrefix(node: EditorMappedNode, context: MappingContext, tokens: EditorToken[]): number {
  let contentStart = node.start
  if (!context.hasAttrs.has(node.path) || INLINE_TYPES.has(node.type ?? '')) return contentStart
  // The attribute lines above a block lie inside its range; the block's own markers start behind them.
  // An attribute line is followed by the rest of its block, so the last line of the range never is one.
  // A later line carries the container prefixes the first one stands behind.
  const column = node.start - context.lineStarts[node.start]!
  for (let line = attributeLine(context.source, contentStart); line !== null && line.next + column < node.end;) {
    addToken(tokens, 'attribute', contentStart, line.end)
    contentStart = line.next + column
    line = attributeLine(context.source, contentStart)
  }
  return contentStart
}

function linkTokens(node: EditorMappedNode, context: MappingContext, tokens: EditorToken[]): void {
  const { source, labelByLink, hasAttrs } = context
  // The label ends at the `]` behind the link's last child, whatever kind of node that is.
  const label = labelByLink.get(node.path) ?? { start: node.start + 1, end: node.start + 1 }
  if (source[node.start] !== '[' || source[label.end] !== ']') return
  addToken(tokens, 'open-marker', node.start, label.start)
  const tail = source.slice(label.end, node.end)
  const close = tail.startsWith('](') ? closingParen(tail) : tail.startsWith('][') ? referenceClose(tail) : 0
  const end = close < 0 ? node.end : label.end + close + 1
  if (close > 0 && tail[1] === '(') {
    addToken(tokens, 'close-marker', label.end, label.end + 2)
    addToken(tokens, 'destination', label.end + 2, label.end + 2 + destinationLength(tail.slice(2, close)))
    addToken(tokens, 'close-marker', end - 1, end)
  } else addToken(tokens, 'close-marker', label.end, end)
  if (end < node.end && hasAttrs.has(node.path) && source[end] === '{') addToken(tokens, 'attribute', end, node.end)
  else if (end < node.end) addToken(tokens, 'close-marker', end, node.end)
}

function codeBlockTokens(node: EditorMappedNode, contentStart: number, authored: string,
  context: MappingContext, tokens: EditorToken[]): void {
  const first = authored.indexOf('\n')
  const last = authored.lastIndexOf('\n')
  if (first >= 0) addToken(tokens, 'fence-open', contentStart, contentStart + first + 1)
  const opener = /`{3,}/.exec(authored)?.[0].length ?? 3
  // The closer stands alone on its line, behind the quote marks of the opener's line and indentation only.
  const closer = first >= 0 ? /^([ \t>]*)(`{3,})[ \t]*$/.exec(authored.slice(last + 1)) : null
  const quotes = (text: string): number => text.split('>').length - 1
  if (closer && closer[2]!.length >= opener && quotes(closer[1]!) ===
    quotes(context.source.slice(context.lineStarts[contentStart], contentStart))) {
    addToken(tokens, 'fence-close', contentStart + last + 1 + closer[1]!.length, node.end)
  }
}

function tableRowTokens(node: EditorMappedNode, contentStart: number,
  context: MappingContext, tokens: EditorToken[]): void {
  const cells = (context.cellsByRow.get(node.path) ?? []).sort((a, b) => a.start - b.start)
  let cell = 0
  for (let index = contentStart; index < node.end; index++) {
    while (cell < cells.length && cells[cell]!.end <= index) cell++
    const inCell = cell < cells.length && cells[cell]!.start <= index
    if (context.source[index] === '|' && !inCell) addToken(tokens, 'table-marker', index, index + 1)
  }
}

function trailingAttribute(node: EditorMappedNode, contentStart: number,
  context: MappingContext, tokens: EditorToken[]): void {
  if (!context.hasAttrs.has(node.path) || contentStart !== node.start) return
  let end = node.start
  if (context.source[end - 1] === '\n') { end--; if (context.source[end - 1] === '\r') end-- }
  else if (context.source[end - 1] === '\r') end--
  const lineStart = context.lineStarts[end]!
  const line = context.source.slice(lineStart, end)
  if (/^\{[^\r\n]+\}$/.test(line)) addToken(tokens, 'attribute', lineStart, lineStart + line.length)
}

function mappedTokens(node: MappedNodeDraft, context: MappingContext): void {
  const tokens: EditorToken[] = []
  const contentStart = attributePrefix(node, context, tokens)
  const authored = context.source.slice(contentStart, node.end)
  if (node.type === 'heading') {
    const marker = /^([ \t]*)(?:={1,6}|#{1,6})[ \t]+/.exec(authored)
    if (marker) addToken(tokens, 'block-marker', contentStart + marker[1]!.length, contentStart + marker[0].length)
  } else if (node.type === 'list_item') {
    const content = context.byPath.get(`${node.path}/children/0`)
    if (content && content.start > contentStart) addToken(tokens, 'block-marker', contentStart, content.start)
  } else if (node.type === 'link') linkTokens(node, context, tokens)
  else if (node.type === 'code_block') codeBlockTokens(node, contentStart, authored, context, tokens)
  else if (node.type === 'table_row') tableRowTokens(node, contentStart, context, tokens)
  trailingAttribute(node, contentStart, context, tokens)
  node.tokens = tokens.sort((a, b) => a.start - b.start || a.end - b.end)
}

function mappedNodes(source: string, ast: AstJsonDocument): EditorMappedNode[] {
  const offsets = byteToUtf16(source)
  const lineStarts = new Int32Array(source.length + 1)
  let lineStart = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n' || source[i] === '\r') lineStart = i + 1
    lineStarts[i + 1] = lineStart
  }
  const result: MappedNodeDraft[] = []
  const hasAttrs = new Set<string>()
  collectMappedNodes(ast, '', offsets, result, hasAttrs)
  const byPath = new Map(result.map((node) => [node.path, node]))
  const context: MappingContext = { source, lineStarts, hasAttrs, byPath,
    labelByLink: linkLabels(result, byPath), cellsByRow: rowCells(result) }
  for (const node of result) mappedTokens(node, context)
  return result.sort((a, b) => a.path.localeCompare(b.path))
}

/** The attribute line `{...}` that starts at `start`: where its text ends and where the next line starts. */
function attributeLine(source: string, start: number): { end: number; next: number } | null {
  if (source[start] !== '{' || source[start + 1] === '{') return null
  let end = start
  while (end < source.length && source[end] !== '\n' && source[end] !== '\r') end++
  if (end === start || source[end - 1] !== '}' || end >= source.length) return null
  return { end, next: end + (source.startsWith('\r\n', end) ? 2 : 1) }
}

/** The index of the unescaped `]` that closes the reference of the link tail `][...`, or -1. */
function referenceClose(tail: string): number {
  for (let at = 2; at < tail.length; at++) {
    if (tail[at] === '\\') at++
    else if (tail[at] === ']') return at
  }
  return -1
}

/** The index of the `)` that closes the destination and title of the link tail `](...`, or -1. */
function destinationEnd(tail: string): number {
  let at = 2
  // A `<` without its `>` opens no angle destination.
  const angle = tail[at] === '<' ? tail.indexOf('>', at) : -1
  if (angle >= 0) return angle + 1
  for (let depth = 0; at < tail.length; at++) {
    const char = tail[at]
    if (char === '\\') at++
    else if (char === '(') depth++
    else if (char === ')' && depth-- === 0) return at
    else if (depth === 0 && (char === ' ' || char === '\t' || char === '\n' || char === '\r')) break
  }
  return at
}

function closingParen(tail: string): number {
  const destination = destinationEnd(tail)
  if (tail[destination] === ')') return destination
  let at = destination
  for (let quote = ''; at < tail.length; at++) {
    const char = tail[at]!
    if (char === '\\') at++
    else if (quote !== '') { if (char === quote) quote = '' }
    else if (char === '"' || char === "'") quote = char
    else if (char === '(') quote = ')'
    else if (char === ')') return at
  }
  return -1
}

/** The length of the destination at the start of the inside of `(...)`: up to a space or tab outside parentheses. */
function destinationLength(inside: string): number {
  if (inside.startsWith('<')) {
    const close = inside.indexOf('>')
    return close < 0 ? inside.length : close + 1
  }
  let depth = 0
  for (let at = 0; at < inside.length; at++) {
    const char = inside[at]
    if (char === '\\') at++
    else if (char === '(') depth++
    else if (char === ')') depth--
    else if (depth === 0 && (char === ' ' || char === '\t' || char === '\n' || char === '\r')) return at
  }
  return inside.length
}

function scalarBoundary(source: string, offset: number): boolean {
  if (offset <= 0 || offset >= source.length) return true
  const before = source.charCodeAt(offset - 1)
  const after = source.charCodeAt(offset)
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff)
}

function validateChanges(source: string, changes: readonly EditorChange[]): void {
  let previousEnd = 0
  changes.forEach((change, index) => {
    if (!Number.isInteger(change.from) || !Number.isInteger(change.to) || change.from < 0 || change.to < change.from ||
      change.to > source.length) {
      throw new EditorChangeError(`change ${index} has an invalid range`)
    }
    if (index > 0 && change.from < previousEnd) throw new EditorChangeError(`change ${index} overlaps or is out of order`)
    if (!scalarBoundary(source, change.from) || !scalarBoundary(source, change.to)) {
      throw new EditorChangeError(`change ${index} splits a Unicode scalar`)
    }
    previousEnd = change.to
  })
}

function nodeSignatures(ast: AstJsonDocument, nodePaths: readonly string[]): Map<string, string> {
  const paths = new Set(nodePaths)
  const signatures = new Map<string, string>()
  const visit = (value: unknown, path: string): unknown => {
    if (!value || typeof value !== 'object') return value
    const reduced = Array.isArray(value)
      ? value.map((child, index) => visit(child, `${path}/${index}`))
      : Object.fromEntries(Object.entries(value).map(([key, child]) =>
        [key, visit(child, `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`)]))
    if (!paths.has(path)) return reduced
    signatures.set(path, JSON.stringify(reduced))
    return { type: (value as { type: string }).type }
  }
  visit(ast, '')
  return signatures
}

function changedPaths(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const changed = new Set<string>()
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(path) === after.get(path)) continue
    let ancestor = path
    while (true) {
      if (changed.has(ancestor)) break
      if (before.has(ancestor) || after.has(ancestor)) changed.add(ancestor)
      if (ancestor === '') break
      ancestor = ancestor.slice(0, ancestor.lastIndexOf('/'))
    }
  }
  return [...changed].sort()
}

function reusableParagraphs(source: string, ast: AstJsonDocument): boolean {
  return /^[\p{L}\p{N}\p{M} .,!?\n]*$/u.test(source) && ast.children.length > 0 && ast.children.every(block =>
    block.type === 'paragraph' && !block.attrs && block.pos?.startColumn === 1 && block.pos.startLine === block.pos.endLine &&
    typeof block.pos.startOffset === 'number' && typeof block.pos.endOffset === 'number' &&
    block.children.every(inline => inline.type === 'text' && typeof inline.pos?.startOffset === 'number' &&
      typeof inline.pos?.endOffset === 'number'))
}

function shiftParagraph(block: AstJsonBlock, offset: number, lines: number): void {
  if (block.type !== 'paragraph') return
  for (const node of [block, ...block.children]) {
    if (node.pos && node.pos.startOffset !== undefined && node.pos.endOffset !== undefined) {
      node.pos.startOffset += offset; node.pos.endOffset += offset
      node.pos.startLine += lines; node.pos.endLine += lines
    }
  }
}

function freezeDeep(root: object): void {
  const pending: object[] = [root]
  while (pending.length) {
    const value = pending.pop()!
    if (Object.isFrozen(value)) continue
    for (const child of Object.values(value) as unknown[]) if (child && typeof child === 'object') pending.push(child)
    Object.freeze(value)
  }
}

function freezeSnapshotRecords(nodes: readonly EditorMappedNode[], identity: NodeIdentitySidecar): void {
  for (const node of nodes) {
    for (const token of node.tokens) Object.freeze(token)
    Object.freeze(node.tokens)
    Object.freeze(node)
  }
  Object.freeze(nodes)
  for (const record of identity.nodes) Object.freeze(record)
  Object.freeze(identity.nodes)
  Object.freeze(identity)
}

function shiftFollowingParagraphs(children: AstJsonBlock[], index: number, delta: number): boolean {
  for (let following = index + 1; following < children.length; following++) {
    const paragraph = children[following]!
    if (paragraph.type !== 'paragraph') return false
    children[following] = {
      ...paragraph,
      pos: { ...paragraph.pos!, startOffset: paragraph.pos!.startOffset + delta, endOffset: paragraph.pos!.endOffset + delta },
      children: paragraph.children.map(inline => ({
        ...inline,
        pos: { ...inline.pos!, startOffset: inline.pos!.startOffset + delta, endOffset: inline.pos!.endOffset + delta },
      })),
    }
  }
  return true
}

function reparseBlock(source: string, previous: InternalEditorSnapshot, change: EditorChange,
  parseDocument: (source: string) => AstJsonDocument, block: AstJsonBlock, index: number,
  start: number, end: number): AstJsonDocument | undefined {
  const fragment = previous.source.slice(start, change.from) + change.insert + previous.source.slice(change.to, end)
  if (!fragment || fragment.includes('\n') || fragment.startsWith(' ') || fragment.endsWith(' ')) return undefined
  const replacement = parseDocument(fragment)
  if (replacement.children.length !== 1 || !reusableParagraphs(fragment, replacement)) return undefined
  const delta = utf8Length(fragment) - (block.pos!.endOffset - block.pos!.startOffset)
  const children = [...previous.ast.children]
  const edited = replacement.children[0]!
  shiftParagraph(edited, block.pos!.startOffset, block.pos!.startLine - 1)
  children[index] = edited
  if (!shiftFollowingParagraphs(children, index, delta)) return undefined
  return { ...previous.ast, children, srcByteLength: utf8Length(source) }
}

function reparseParagraph(
  source: string, previous: InternalEditorSnapshot, changes: readonly EditorChange[],
  parseDocument: (source: string) => AstJsonDocument,
): AstJsonDocument | undefined {
  if (!reusableParagraphs(previous.source, previous.ast)) return undefined
  if (!changes.length) return previous.ast
  if (changes.length !== 1) return undefined
  const change = changes[0]!
  if (!/^[\p{L}\p{N}\p{M} .,!?]*$/u.test(change.insert) || change.insert.includes('\n')) return undefined
  const offsets = byteToUtf16(previous.source)
  for (const [index, block] of previous.ast.children.entries()) {
    if (block.type !== 'paragraph' || !block.pos || block.pos.startOffset === undefined ||
      block.pos.endOffset === undefined) return undefined
    const start = offsets[block.pos.startOffset]!, end = offsets[block.pos.endOffset]!
    if (change.from < start || change.to > end) continue
    return reparseBlock(source, previous, change, parseDocument, block, index, start, end)
  }
  return undefined
}

function matchingPreviousNode(old: EditorMappedNode, changes: readonly EditorChange[], deltas: readonly number[],
  candidates: ReadonlyMap<string, EditorMappedNode[]>): EditorMappedNode | undefined {
  let low = 0, high = changes.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (changes[mid]!.to <= old.start) low = mid + 1
    else high = mid
  }
  if (low < changes.length && changes[low]!.from < old.end) return undefined
  const delta = deltas[low]!
  const start = old.start + delta, end = old.end + delta
  const matches = candidates.get(`${old.type ?? ''}:${start}:${end}`) ?? []
  return matches.length === 1 ? matches[0] : undefined
}

function mappedParent(path: string, paths: ReadonlySet<string>): string {
  let parent = path.slice(0, path.lastIndexOf('/'))
  while (parent !== '' && !paths.has(parent)) parent = parent.slice(0, parent.lastIndexOf('/'))
  return parent
}

interface ParentMatch {
  oldIds: ReadonlyMap<string, string>
  ids: Map<string, string>
  oldPaths: ReadonlySet<string>
  newPaths: ReadonlySet<string>
  oldNodes: ReadonlyMap<string, EditorMappedNode>
  newNodes: ReadonlyMap<string, EditorMappedNode>
  changes: readonly EditorChange[]
  before: string
  after: string
}

/** An enclosing node may grow around a newly inserted sibling while keeping its own opener. */
function shiftBefore(changes: readonly EditorChange[], start: number): number {
  let delta = 0
  for (const change of changes) {
    if (change.to < start || (change.to === start && change.from < start)) {
      delta += change.insert.length - (change.to - change.from)
    }
  }
  return delta
}

function continuingParent(old: EditorMappedNode, next: EditorMappedNode, context: ParentMatch): boolean {
  if (old.type !== next.type) return false
  const shifted = old.start + shiftBefore(context.changes, old.start)
  if (next.start === shifted) return true
  const leading = context.changes.find(change => change.from === old.start)
  if (leading && next.start === shifted + leading.insert.length - (leading.to - leading.from)) return true
  let delta = 0
  for (const change of context.changes) {
    if (change.to <= old.start) delta += change.insert.length - (change.to - change.from)
    else break
  }
  if (old.start + delta !== next.start) return false
  const inside = context.changes.find(change => (change.from < old.end && change.to > old.start) ||
    (change.from === change.to && change.from > old.start && change.from <= old.end))
  if (!inside || inside.from <= old.start) return false
  const prefix = context.before.slice(old.start, inside.from)
  return context.after.startsWith(prefix, next.start)
}

function matchedParent(oldPath: string, newPath: string, context: ParentMatch): boolean {
  const oldParent = mappedParent(oldPath, context.oldPaths)
  const newParent = mappedParent(newPath, context.newPaths)
  const oldId = context.oldIds.get(oldParent)
  if (oldId === undefined) return false
  if (context.ids.get(newParent) === oldId) return true
  if (context.ids.has(newParent)) return false
  const oldNode = context.oldNodes.get(oldParent)
  const newNode = context.newNodes.get(newParent)
  if (!oldNode || !newNode || !continuingParent(oldNode, newNode, context)) return false
  if (!matchedParent(oldParent, newParent, context)) return false
  context.ids.set(newParent, oldId)
  return true
}

function sameStructuralChild(previous: AstJsonDocument, ast: AstJsonDocument,
  oldParent: string, newParent: string, oldPath: string, newPath: string): boolean {
  const suffix = oldPath.slice(oldParent.length)
  const slot = /^\/([^/]+)\/(\d+)$/u.exec(suffix)
  if (!slot) return false
  const oldNode = nodeAtPointer(previous, oldPath)
  const newNode = nodeAtPointer(ast, newPath)
  if (!oldNode || !newNode || oldNode.type !== newNode.type) return false
  const oldOwner = nodeAtPointer(previous, oldParent) as unknown as Record<string, unknown> | undefined
  const newOwner = nodeAtPointer(ast, newParent) as unknown as Record<string, unknown> | undefined
  const oldChildren = oldOwner?.[slot[1]!]
  const newChildren = newOwner?.[slot[1]!]
  return Array.isArray(oldChildren) && Array.isArray(newChildren) && oldChildren.length === newChildren.length
}

function matchingTableColumn(previous: AstJsonDocument, oldParent: string, newParent: string, oldPath: string,
  oldIds: ReadonlyMap<string, string>, newById: ReadonlyMap<string, string>): string | undefined {
  const column = /^\/columns\/(\d+)$/u.exec(oldPath.slice(oldParent.length))?.[1]
  if (column === undefined) return undefined
  const table = nodeAtPointer(previous, oldParent)
  if (table?.type !== 'table') return undefined
  for (const [bodyIndex, body] of table.children.entries()) {
    if (body.type !== 'table_head' && body.type !== 'table_body' && body.type !== 'table_foot') continue
    for (const rowIndex of body.children.keys()) {
      const cellId = oldIds.get(`${oldParent}/children/${bodyIndex}/children/${rowIndex}/children/${column}`)
      const mapped = cellId && newById.get(cellId)
      const nextCell = new RegExp(`^${newParent}/children/\\d+/children/\\d+/children/(\\d+)$`, 'u').exec(mapped ?? '')
      if (nextCell) return `${newParent}/columns/${nextCell[1]}`
    }
  }
  return undefined
}

function matchingUnpositionedPath(previous: AstJsonDocument, ast: AstJsonDocument, parentUnchanged: boolean,
  oldParent: string, newParent: string, oldPath: string,
  oldIds: ReadonlyMap<string, string>, newById: ReadonlyMap<string, string>): string | undefined {
  const oldNode = nodeAtPointer(previous, oldPath)
  if (oldNode?.type === 'table_column') {
    const nextPath = matchingTableColumn(previous, oldParent, newParent, oldPath, oldIds, newById)
    if (nextPath && nodeAtPointer(ast, nextPath)?.type === oldNode.type) return nextPath
    const sameIndex = newParent + oldPath.slice(oldParent.length)
    return parentUnchanged && sameStructuralChild(previous, ast, oldParent, newParent, oldPath, sameIndex)
      ? sameIndex : undefined
  }
  const nextPath = newParent + oldPath.slice(oldParent.length)
  return sameStructuralChild(previous, ast, oldParent, newParent, oldPath, nextPath) ? nextPath : undefined
}

function matchUnpositionedNodes(previous: InternalEditorSnapshot, ast: AstJsonDocument, source: string, paths: readonly string[],
  ids: Map<string, string>, oldIds: ReadonlyMap<string, string>, nodes: readonly EditorMappedNode[]): void {
  const oldPaths = new Set(oldIds.keys())
  const newPaths = new Set(paths)
  const positioned = new Set(previous.nodes.map(node => node.path))
  const newPositioned = new Set(nodes.map(node => node.path))
  const newById = new Map([...ids].map(([path, id]) => [id, path]))
  const oldMapped = new Map(previous.nodes.map(node => [node.path, node]))
  const newMapped = new Map(nodes.map(node => [node.path, node]))
  for (const oldPath of oldPaths) {
    if (!oldPath || positioned.has(oldPath)) continue
    const oldParent = mappedParent(oldPath, oldPaths)
    const parentId = oldIds.get(oldParent)
    if (!parentId) continue
    const newParent = newById.get(parentId)
    if (newParent === undefined) continue
    const oldOwner = oldMapped.get(oldParent)
    const newOwner = newMapped.get(newParent)
    const parentUnchanged = oldOwner !== undefined && newOwner !== undefined &&
      previous.source.slice(oldOwner.start, oldOwner.end) === source.slice(newOwner.start, newOwner.end)
    const nextPath = matchingUnpositionedPath(previous.ast, ast, parentUnchanged,
      oldParent, newParent, oldPath, oldIds, newById)
    if (!nextPath || !newPaths.has(nextPath) || newPositioned.has(nextPath) || ids.has(nextPath)) continue
    const id = oldIds.get(oldPath)!
    ids.set(nextPath, id)
    newById.set(id, nextPath)
  }
}

function previousNodeIds(previous: InternalEditorSnapshot | undefined, ast: AstJsonDocument, nodes: readonly EditorMappedNode[],
  changes: readonly EditorChange[], source: string, paths: readonly string[]): Map<string, string> {
  const ids = new Map<string, string>()
  if (!previous) return ids
  ids.set('', previous.identity.nodes.find((entry) => entry.path === '')!.id)
  const oldIds = new Map(previous.identity.nodes.map((entry) => [entry.path, entry.id]))
  const context: ParentMatch = { oldIds, ids, oldPaths: new Set(oldIds.keys()), newPaths: new Set(paths),
    oldNodes: new Map(previous.nodes.map(node => [node.path, node])),
    newNodes: new Map(nodes.map(node => [node.path, node])), changes, before: previous.source, after: source }
  const candidates = new Map<string, EditorMappedNode[]>()
  for (const node of nodes) {
    const key = `${node.type ?? ''}:${node.start}:${node.end}`
    const bucket = candidates.get(key) ?? []
    bucket.push(node)
    candidates.set(key, bucket)
  }
  const deltas = [0]
  for (const change of changes) deltas.push(deltas.at(-1)! + change.insert.length - (change.to - change.from))
  for (const old of previous.nodes) {
    if (old.path === '') continue
    const match = matchingPreviousNode(old, changes, deltas, candidates)
    if (match === undefined) continue
    if (!matchedParent(old.path, match.path, context)) continue
    const id = oldIds.get(old.path)
    if (id && !ids.has(match.path)) ids.set(match.path, id)
  }
  matchUnpositionedNodes(previous, ast, source, paths, ids, oldIds, nodes)
  return ids
}

/** Carry only host identity from nodes whose session handles survive the reparse. */
function carryHostIdentity(ast: AstJsonDocument, previous: AstJsonDocument,
  oldIds: ReadonlyMap<string, string>, ids: ReadonlyMap<string, string>): void {
  const declaration = previous.extensions?.find(entry => entry.name === 'carve.identity' && entry.version === '1')
  if (!declaration) return
  if (!ast.extensions?.some(entry => entry.name === 'carve.identity')) {
    ast.extensions = [...(ast.extensions ?? []), structuredClone(declaration)]
  }
  const oldPaths = new Map([...oldIds].map(([path, id]) => [id, path]))
  for (const [path, id] of ids) {
    const oldPath = oldPaths.get(id)
    if (oldPath === undefined) continue
    const oldNode = nodeAtPointer(previous, oldPath)
    const newNode = nodeAtPointer(ast, path)
    if (!oldNode || !newNode || oldNode.type !== newNode.type) continue
    if (oldNode === newNode) continue
    const identity = oldNode.data?.['carve.identity']
    if (identity === undefined) continue
    newNode.data = { ...newNode.data, 'carve.identity': structuredClone(identity) }
  }
}

function carryPriorIdentity(ast: AstJsonDocument, priorTree: AstJsonDocument | undefined,
  previous: InternalEditorSnapshot | undefined, paths: readonly string[], ids: ReadonlyMap<string, string>): void {
  const prior = previous?.ast ?? priorTree
  if (!prior) return
  const oldIds = previous
    ? new Map(previous.identity.nodes.map(entry => [entry.path, entry.id]))
    : new Map(paths.map(path => [path, ids.get(path)!]))
  carryHostIdentity(ast, prior, oldIds, ids)
}

/**
 * Create a source-authoritative editing session. Updates use UTF-16 offsets,
 * apply atomically, and always produce the same AST/map as a fresh parse.
 */
export function createEditorSessionInternal(
  initialSource: string,
  parseDocument: (source: string, options?: ParseOptions) => AstJsonDocument,
  options: ParseOptions = {},
  allowParagraphReuse = false,
  priorTree?: AstJsonDocument,
): EditorSession {
  if (priorTree) validateTree(priorTree, undefined, undefined, options.extensions ?? [])
  const session = globalThis.crypto?.randomUUID?.() ?? `s${Date.now().toString(36)}-${(++sessionCounter).toString(36)}`
  let nextId = 0
  const pathsByAst = new WeakMap<AstJsonDocument, readonly string[]>()
  const build = (source: string, revision: number, previous?: InternalEditorSnapshot,
    changes: readonly EditorChange[] = []): InternalEditorSnapshot => {
    let parsedSourceBytes = 0
    const parse = (text: string): AstJsonDocument => {
      parsedSourceBytes += new TextEncoder().encode(text).length
      return parseDocument(text, { ...options, positions: true })
    }
    const incremental = allowParagraphReuse && previous && !options.extensions?.length && !options.includes
      ? reparseParagraph(source, previous, changes, parse) : undefined
    const ast = incremental ?? parse(source)
    const reusedPreviousTree = incremental !== undefined && (changes.length === 0 || ast.children.length > 1)
    const nodes = mappedNodes(source, ast)
    const paths = astNodePaths(ast)
    const ids = previousNodeIds(previous, ast, nodes, changes, source, paths)
    pathsByAst.set(ast, paths)
    for (const path of paths) if (!ids.has(path)) ids.set(path, `n${nextId++}`)
    carryPriorIdentity(ast, priorTree, previous, paths, ids)
    freezeDeep(ast)
    const identity = nodeIdentityForPaths(paths, session, ids)
    freezeSnapshotRecords(nodes, identity)
    return Object.freeze({ revision, source, ast, nodes, identity, parsedSourceBytes, reusedPreviousTree })
  }
  let current = build(initialSource, 0)
  // A read-only session never needs change signatures. Compute them on its first edit.
  let signatures: Map<string, string> | null = null
  return {
    snapshot: () => current,
    update(changes) {
      validateChanges(current.source, changes)
      const parts: string[] = []
      let cursor = 0
      for (const change of changes) {
        parts.push(current.source.slice(cursor, change.from), change.insert)
        cursor = change.to
      }
      parts.push(current.source.slice(cursor))
      const source = parts.join('')
      if (source === current.source) {
        const unchanged = Object.freeze({ ...current, revision: current.revision + 1, parsedSourceBytes: 0,
          reusedPreviousTree: true, changedPaths: Object.freeze([] as string[]) })
        current = unchanged
        return unchanged
      }
      const next = build(source, current.revision + 1, current, changes)
      let paths: string[]
      if (next.reusedPreviousTree && changes.length === 1) {
        const at = changes[0]!.from
        const edited = current.nodes.find(node => /^\/children\/\d+$/u.test(node.path) && node.start <= at && at <= node.end)
        const index = edited === undefined ? -1 : Number(edited.path.slice('/children/'.length))
        const delta = source.length - current.source.length
        paths = index < 0 ? [''] : ['', ...pathsByAst.get(next.ast)!.filter(path => {
          const match = /^\/children\/(\d+)(?:\/|$)/u.exec(path)
          return match !== null && (Number(match[1]) === index || (delta !== 0 && Number(match[1]) > index))
        })]
        signatures = null
      } else {
        const nextSignatures = nodeSignatures(next.ast, pathsByAst.get(next.ast)!)
        paths = changedPaths(signatures ?? nodeSignatures(current.ast, pathsByAst.get(current.ast)!), nextSignatures)
        signatures = nextSignatures
      }
      const update = Object.freeze({ ...next, changedPaths: Object.freeze(paths.sort()) })
      current = next
      return update
    },
  }
}

let sessionCounter = 0

/** Create a source-authoritative editor session backed by the 0.2 parser. */
export function createEditorSession(source: string, options: ParseOptions = {}, priorTree?: DocumentNode): EditorSession {
  return createEditorSessionInternal(source, (text, parseOptions) => parse(text, parseOptions), options, true, priorTree)
}
