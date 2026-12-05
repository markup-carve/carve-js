import { cloneTree, forEachSlot, type DocumentNode, type Node } from './ast.ts'
import { parse, parseTree, render, resolveTree } from './api.ts'
import { buildSource } from './ast-blocks.ts'
import { mapPositions, sourceText } from './byte-source.ts'
import { holdsSnippetUse } from './snippet-expand.ts'
import { CarveOptionError, type ParseOptions, type RenderOptions } from './options.ts'

export interface StreamingSnapshot {
  readonly tree: DocumentNode
  readonly html: string
  readonly changed: readonly number[]
}

export interface StreamingSession {
  append(chunk: string | Uint8Array): StreamingSnapshot
  snapshot(): StreamingSnapshot
  finish(): StreamingSnapshot
}

export type StreamingOptions = ParseOptions & RenderOptions

function appendBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const result = new Uint8Array(left.length + right.length)
  result.set(left)
  result.set(right, left.length)
  return result
}

function joinedBytes(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const result = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) { result.set(chunk, at); at += chunk.length }
  return result
}

function blockValues(tree: DocumentNode, options: StreamingOptions): string[] {
  return tree.children.map(child => {
    const isolated = { ...tree, children: [cloneTree(child)] }
    let html = ''
    try { html = render(isolated, options) } catch { /* The full document still supplies the HTML. */ }
    return JSON.stringify([child, html])
  })
}

function changedIndexes(before: readonly string[], after: readonly string[]): number[] {
  const changed: number[] = []
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (before[index] !== after[index]) changed.push(index)
  }
  return changed
}

/** Move a tail node into the coordinate system of the whole byte source. */
function movePositions(node: Node, byteOffset: number, lineOffset: number): void {
  const pos = node.pos
  if (pos !== undefined && pos.file === undefined) {
    pos.startOffset += byteOffset
    pos.endOffset += byteOffset
    pos.startLine += lineOffset
    pos.endLine += lineOffset
  }
  forEachSlot(node, children => { for (const child of children) movePositions(child, byteOffset, lineOffset) })
}

function lineCount(bytes: Uint8Array): number {
  let count = 0
  for (const byte of bytes) if (byte === 10) count++
  return count
}

/** Parse one byte slice while retaining the whole document's frontmatter rule. */
function parseSlice(bytes: Uint8Array, first: boolean): DocumentNode {
  const source = sourceText(bytes)
  const tree = buildSource(source.text, true, null, null, false, null, null, first, bytes.length).document
  mapPositions(source, tree)
  return tree
}

/** A blank line after a top-level paragraph is a conservative closed syntax boundary. */
function closedParagraph(bytes: Uint8Array, first: boolean): { cut: number, tree: DocumentNode } | null {
  for (let at = bytes.length - 1; at > 0; at--) {
    if (bytes[at] !== 10 || bytes[at - 1] !== 10) continue
    // Keep the blank line in the tail: typed metadata and other openers read it as context.
    const cut = at
    const tree = parseSlice(bytes.slice(0, cut), first)
    const last = tree.children.at(-1)
    if (last?.type === 'paragraph' && last.role === undefined && last.pos !== undefined &&
        last.pos.endOffset <= cut - 1) return { cut, tree }
    return null
  }
  return null
}

/** Definitions and snippets affect earlier inline syntax, not just resolution. */
function affectsEarlierSyntax(tree: DocumentNode): boolean {
  return holdsSnippetUse(tree) || tree.children.some(child =>
    child.type === 'link_reference_definition' || child.type === 'abbreviation_def' || child.type === 'snippet_definition')
}

interface SyntaxState {
  tail: Uint8Array
  chunks: Uint8Array[]
  sourceLength: number
  retained: DocumentNode['children']
  retainedBytes: number
  retainedLines: number
  globalSyntax: boolean
  parseMilliseconds: number
  plain: boolean
  parseOptions: ParseOptions
}

function syntaxState(options: StreamingOptions, parseOptions: ParseOptions): SyntaxState {
  return { tail: new Uint8Array(0), chunks: [], sourceLength: 0, retained: [], retainedBytes: 0,
    retainedLines: 0, globalSyntax: false, parseMilliseconds: 0,
    plain: options.includes === undefined && options.extensions === undefined && options.positions !== false, parseOptions }
}

function retainBoundary(state: SyntaxState, boundary: { cut: number, tree: DocumentNode }): void {
  for (const child of boundary.tree.children) movePositions(child, state.retainedBytes, state.retainedLines)
  state.retained.push(...boundary.tree.children)
  state.retainedBytes += boundary.cut
  state.retainedLines += lineCount(state.tail.subarray(0, boundary.cut))
  state.tail = state.tail.slice(boundary.cut)
}

/** Advance only the syntactic state. Rendering and resolution happen at the caller. */
function advanceSyntax(state: SyntaxState, added: Uint8Array): { raw: DocumentNode, source?: Uint8Array } {
  state.chunks.push(added)
  state.sourceLength += added.length
  state.tail = appendBytes(state.tail, added)
  const started = performance.now()
  const canRetain = state.plain && !state.globalSyntax
  const boundary = canRetain ? closedParagraph(state.tail, state.retainedBytes === 0) : null
  const candidate = boundary !== null && affectsEarlierSyntax(boundary.tree)
  if (boundary !== null && !candidate) retainBoundary(state, boundary)
  const parsed = canRetain ? parseSlice(state.tail, state.retainedBytes === 0)
    : parseTree(state.tail, state.parseOptions).document
  state.globalSyntax ||= candidate || affectsEarlierSyntax(parsed)
  if (state.globalSyntax || !canRetain) {
    const source = joinedBytes(state.chunks, state.sourceLength)
    const raw = parseTree(source, state.parseOptions).document
    state.parseMilliseconds += performance.now() - started
    return { raw, source }
  }
  for (const child of parsed.children) movePositions(child, state.retainedBytes, state.retainedLines)
  const raw: DocumentNode = { ...parsed, children: [...state.retained, ...parsed.children],
    srcByteLength: state.retainedBytes + state.tail.length }
  state.parseMilliseconds += performance.now() - started
  return { raw }
}

/** Parse-phase benchmark handle used by the shared adapter. */
export function createStreamingSyntaxBenchmark(): { append(chunk: Uint8Array): void, milliseconds(): number } {
  const state = syntaxState({}, {})
  return { append(chunk) { advanceSyntax(state, chunk) }, milliseconds() { return state.parseMilliseconds } }
}

/** An append-only parse and render session. */
export function createStreamingSession(options: StreamingOptions = {}): StreamingSession {
  const { positions, ...renderOptions } = options
  const parseOptions: ParseOptions = {
    ...(options.extensions === undefined ? {} : { extensions: options.extensions }),
    ...(options.includes === undefined ? {} : { includes: options.includes }),
    ...(options.headingIds === undefined ? {} : { headingIds: options.headingIds }),
    ...(positions === undefined ? {} : { positions }),
  }
  const state = syntaxState(options, parseOptions)
  let closed = false
  let tree = parse(state.tail, parseOptions)
  let html = render(state.tail, renderOptions)
  let blocks = blockValues(tree, renderOptions)
  const current = (): StreamingSnapshot => ({ tree, html, changed: [] })
  const session: StreamingSession = {
    append(chunk) {
      if (closed) throw new CarveOptionError('session', 'already finished')
      const added = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk.slice()
      const { raw, source } = advanceSyntax(state, added)
      const nextTree = source === undefined ? resolveTree(cloneTree(raw), parseOptions).document : parse(source, parseOptions)
      const nextHtml = source === undefined ? render(cloneTree(raw), renderOptions) : render(source, renderOptions)
      const nextBlocks = blockValues(nextTree, renderOptions)
      const changed = changedIndexes(blocks, nextBlocks)
      tree = nextTree
      html = nextHtml
      blocks = nextBlocks
      return { tree, html, changed }
    },
    snapshot: current,
    finish() { closed = true; state.tail = new Uint8Array(0); state.retained = []; state.chunks = []; blocks = []; return current() },
  }
  return session
}
