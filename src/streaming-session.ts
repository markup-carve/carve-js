import { cloneTree, forEachSlot, type DocumentNode, type Node, type ReadonlyDocumentNode } from './ast.ts'
import { dropPositions, parseForRender, parseTree, render, renderBlockFragments, renderWithFragments, resolveTree } from './api.ts'
import { append } from './append.ts'
import { buildSource, type OuterScope } from './ast-blocks.ts'
import { mapPositions, sourceText } from './byte-source.ts'
import { holdsSnippetUse } from './snippet-expand.ts'
import { CarveOptionError, readOptions, type ParseOptions, type RenderOptions } from './options.ts'
import { checkLength } from './render-input.ts'

/** @experimental Staged (C2-T-060): the shape may change in a 0.2.x minor. */
export interface StreamingSnapshot {
  readonly tree: ReadonlyDocumentNode
  readonly html: string
  readonly changed: readonly number[]
}

/** @experimental Staged (C2-T-060): the shape may change in a 0.2.x minor. */
export interface StreamingSession {
  append(chunk: string | Uint8Array): StreamingSnapshot
  snapshot(): StreamingSnapshot
  finish(): StreamingSnapshot
}

/** @experimental Staged (C2-T-060): the shape may change in a 0.2.x minor. */
export type StreamingOptions = ParseOptions & RenderOptions

function appendOffsets(left: Uint8Array, right: Uint8Array): Uint8Array {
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

interface Rendered { tree: DocumentNode, html: string, blocks: string[] }

type Parsed = ReturnType<typeof parseForRender>

/** One render of the resolved tree gives the HTML of the snapshot and of its blocks, so a host callback runs once. */
function rendered({ tree, lines, lost }: Parsed, options: RenderOptions, source: () => Uint8Array, hidePositions = false): Rendered {
  const { html, fragments, lost: lostInRender } = renderWithFragments(tree, { ...options, strictLosses: false }, lines)
  // C2-T-057: `render` refuses the source with its own record of the losses.
  if (options.strictLosses === true && (lost || lostInRender)) render(source(), options)
  if (hidePositions) dropPositions(tree)
  return { tree, html, blocks: tree.children.map((child, index) => JSON.stringify([child, fragments[index]])) }
}

interface StableBlocks {
  children: DocumentNode['children']
  fragments: string[]
  values: string[]
}

const LOCAL_INLINE_LEAVES: ReadonlySet<Node['type']> = new Set([
  'text', 'code', 'literal_inline', 'raw_inline', 'soft_break', 'hard_break', 'non_breaking_space',
])
const LOCAL_INLINE_PARENTS: ReadonlySet<Node['type']> = new Set([
  'emphasis', 'strong', 'strike', 'underline', 'highlight', 'subscript', 'superscript', 'small_caps', 'span',
])

function localInline(node: Node): boolean {
  if (LOCAL_INLINE_LEAVES.has(node.type)) return true
  return LOCAL_INLINE_PARENTS.has(node.type) && 'children' in node && node.children.every(localInline)
}

/** These blocks have no references, numbering, or document-wide render facts. */
function localBlock(node: Node): boolean {
  if (node.type === 'paragraph') {
    return node.role === undefined && node.caption === undefined && node.children.every(localInline)
  }
  if (node.type === 'code_block') {
    return node.caption === undefined && node.title === undefined && node.groupLabel === undefined
  }
  if (node.type === 'list' || node.type === 'list_item') return node.children.every(localBlock)
  if (node.type === 'block_quote' && node.caption === undefined) return node.children.every(localBlock)
  if (node.type === 'div' && node.title === undefined && node.groupLabel === undefined) {
    return node.children.every(localBlock)
  }
  return node.type === 'raw_block' || node.type === 'thematic_break'
}

function resolvedStep(raw: DocumentNode, options: ParseOptions): Parsed {
  const { document: tree, resolution } = resolveTree(cloneTree(raw), options)
  return { tree, lines: resolution.markupLines, lost: false }
}

/** Closed locally resolved blocks keep their tree, HTML fragment, and changed-index value. */
function reuseLocalBlocks(raw: DocumentNode, retained: number, cache: StableBlocks): Rendered | null {
  if (retained < cache.children.length || !raw.children.every(localBlock)) return null
  const suffixRaw: DocumentNode = { ...raw, children: raw.children.slice(cache.children.length) }
  const suffix = resolveTree(cloneTree(suffixRaw)).document
  const fragments = renderBlockFragments(suffix)
  const values = suffix.children.map((child, index) => JSON.stringify([child, fragments[index]]))
  const prefix = cloneTree({ ...suffix, children: cache.children }).children
  const tree: DocumentNode = { ...suffix, children: [...prefix, ...suffix.children] }
  const added = retained - cache.children.length
  if (added > 0) {
    append(cache.children, cloneTree({ ...suffix, children: suffix.children.slice(0, added) }).children)
    append(cache.fragments, fragments.slice(0, added))
    append(cache.values, values.slice(0, added))
  }
  const allFragments = [...cache.fragments, ...fragments.slice(added)]
  return { tree, html: allFragments.join('').slice(1), blocks: [...cache.values, ...values.slice(added)] }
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
function parseSlice(bytes: Uint8Array, first: boolean, scope: OuterScope | null = null): DocumentNode {
  const source = sourceText(bytes)
  const tree = buildSource(source.text, true, scope?.abbreviations ?? null, null, false,
    scope?.linkKeys ?? null, null, first, bytes.length).document
  mapPositions(source, tree)
  return tree
}

/** A blank line after a top-level paragraph is a conservative closed syntax boundary. */
function closedParagraph(bytes: Uint8Array, first: boolean, scope: OuterScope): { cut: number, tree: DocumentNode } | null {
  for (let at = bytes.length - 1; at > 0; at--) {
    if (bytes[at] !== 10) continue
    let start = at
    while (start > 0 && bytes[start - 1] !== 10) start--
    if (start === 0 || !blankBytes(bytes, start, at)) continue
    // Keep the blank line in the tail: typed metadata and other openers read it as context.
    const cut = start
    const tree = parseSlice(bytes.slice(0, cut), first, scope)
    const last = tree.children.at(-1)
    if (last?.type === 'paragraph' && last.role === undefined && last.pos !== undefined &&
        last.pos.endOffset <= cut - 1) return { cut, tree }
    return null
  }
  return null
}

function blankBytes(bytes: Uint8Array, start: number, end: number): boolean {
  for (let at = start; at < end; at++) {
    const byte = bytes[at]
    if (byte !== 32 && byte !== 9 && byte !== 13) return false
  }
  return true
}

/** Definitions change inline scope; snippets need the complete parse facts for expansion. */
function needsCompleteParse(tree: DocumentNode): boolean {
  return holdsSnippetUse(tree) || tree.children.some(child => child.type === 'snippet_definition')
}

/** First definition wins, including when a later tail repeats a retained label. */
function definitionScope(children: DocumentNode['children'], prior: OuterScope): OuterScope {
  const linkKeys = new Set(prior.linkKeys ?? [])
  const abbreviations = new Map(prior.abbreviations)
  for (const child of children) {
    if (child.type === 'link_reference_definition') linkKeys.add(child.key)
    if (child.type === 'abbreviation_def' && !abbreviations.has(child.key)) abbreviations.set(child.key, child.expansion)
  }
  return { linkKeys, abbreviations }
}

function sameScope(left: OuterScope, right: OuterScope): boolean {
  if (left.linkKeys?.size !== right.linkKeys?.size || left.abbreviations.size !== right.abbreviations.size) return false
  for (const key of left.linkKeys ?? []) if (!right.linkKeys?.has(key)) return false
  for (const [key, value] of left.abbreviations) if (right.abbreviations.get(key) !== value) return false
  return true
}

interface SyntaxState {
  tail: Uint8Array
  chunks: Uint8Array[]
  sourceLength: number
  retained: DocumentNode['children']
  retainedBytes: number
  retainedLines: number
  globalSyntax: boolean
  retainedScope: OuterScope
  scope: OuterScope
  parseMilliseconds: number
  plain: boolean
  parseOptions: ParseOptions
}

function syntaxState(options: StreamingOptions, parseOptions: ParseOptions): SyntaxState {
  return { tail: new Uint8Array(0), chunks: [], sourceLength: 0, retained: [], retainedBytes: 0,
    retainedLines: 0, globalSyntax: false,
    retainedScope: { linkKeys: new Set(), abbreviations: new Map() },
    scope: { linkKeys: new Set(), abbreviations: new Map() }, parseMilliseconds: 0,
    plain: options.includes === undefined && options.extensions === undefined && options.positions !== false &&
      // The lines of a render come from the parse of the whole source.
      options.sourceLines !== true &&
      (options.profile === undefined || options.profile === 'full'), parseOptions }
}

function retainBoundary(state: SyntaxState, boundary: { cut: number, tree: DocumentNode }): void {
  for (const child of boundary.tree.children) movePositions(child, state.retainedBytes, state.retainedLines)
  state.retainedScope = definitionScope(boundary.tree.children, state.retainedScope)
  append(state.retained, boundary.tree.children)
  state.retainedBytes += boundary.cut
  state.retainedLines += lineCount(state.tail.subarray(0, boundary.cut))
  state.tail = state.tail.slice(boundary.cut)
}

/** Re-read retained inline syntax only when a global definition changes its scope. */
function reconcileScope(state: SyntaxState, parsed: DocumentNode): DocumentNode {
  const scope = definitionScope(parsed.children, state.retainedScope)
  if (sameScope(state.scope, scope)) return parsed
  state.scope = scope
  if (state.retainedBytes > 0) {
    const prefix = joinedBytes(state.chunks, state.sourceLength).slice(0, state.retainedBytes)
    state.retained = parseSlice(prefix, true, scope).children
  }
  return parseSlice(state.tail, state.retainedBytes === 0, scope)
}

/** Advance only the syntactic state. Rendering and resolution happen at the caller. */
function advanceSyntax(state: SyntaxState, added: Uint8Array): { raw: DocumentNode } | { source: Uint8Array } {
  state.chunks.push(added)
  state.sourceLength += added.length
  if (!state.plain || state.globalSyntax) return { source: joinedBytes(state.chunks, state.sourceLength) }
  state.tail = appendOffsets(state.tail, added)
  const started = performance.now()
  const boundary = closedParagraph(state.tail, state.retainedBytes === 0, state.scope)
  if (boundary !== null && !needsCompleteParse(boundary.tree)) retainBoundary(state, boundary)
  const slice = parseSlice(state.tail, state.retainedBytes === 0, state.scope)
  state.globalSyntax = (boundary !== null && needsCompleteParse(boundary.tree)) || needsCompleteParse(slice)
  if (state.globalSyntax) {
    state.parseMilliseconds += performance.now() - started
    return { source: joinedBytes(state.chunks, state.sourceLength) }
  }
  const parsed = reconcileScope(state, slice)
  for (const child of parsed.children) movePositions(child, state.retainedBytes, state.retainedLines)
  const raw: DocumentNode = { ...parsed, children: [...state.retained, ...parsed.children],
    srcByteLength: state.retainedBytes + state.tail.length }
  state.parseMilliseconds += performance.now() - started
  return { raw }
}

/** Parse-phase benchmark handle used by the shared adapter. */
export function createStreamingSyntaxBenchmark(): { append(chunk: Uint8Array): void, milliseconds(): number } {
  const state = syntaxState({}, {})
  return { append(chunk) {
    const step = advanceSyntax(state, chunk)
    if (!('source' in step)) return
    const started = performance.now()
    parseTree(step.source, state.parseOptions)
    state.parseMilliseconds += performance.now() - started
  }, milliseconds() { return state.parseMilliseconds } }
}

/**
 * An append-only parse and render session.
 *
 * @experimental Staged (C2-T-060): the shape may change in a 0.2.x minor.
 */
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
  const settings = readOptions(renderOptions, 'render')
  const complete = (source: Uint8Array): Rendered => {
    checkLength(sourceText(source).text, settings)
    // C2-H-016: `sourceLines` reads the positions that the tree of the snapshot may leave out.
    const hidden = positions === false && settings.sourceLines
    const parsed = parseForRender(source, hidden ? { ...parseOptions, positions: true } : parseOptions, settings)
    return rendered(parsed, renderOptions, () => source, hidden)
  }
  let { tree, html, blocks } = complete(state.tail)
  const stable: StableBlocks = { children: [], fragments: [], values: [] }
  const plainOptions = Object.keys(options).length === 0
  const current = (): StreamingSnapshot => ({ tree, html, changed: [] })
  const session: StreamingSession = {
    append(chunk) {
      if (closed) throw new CarveOptionError('session', 'already finished')
      const added = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : Uint8Array.from(chunk)
      const step = advanceSyntax(state, added)
      const reused = plainOptions && 'raw' in step ? reuseLocalBlocks(step.raw, state.retained.length, stable) : null
      if (reused === null) { stable.children = []; stable.fragments = []; stable.values = [] }
      const next = reused ?? ('source' in step ? complete(step.source)
        : rendered(resolvedStep(step.raw, parseOptions), renderOptions, () => joinedBytes(state.chunks, state.sourceLength)))
      const changed = changedIndexes(blocks, next.blocks)
      tree = next.tree
      html = next.html
      blocks = next.blocks
      return { tree, html, changed }
    },
    snapshot: current,
    finish() {
      closed = true
      state.tail = new Uint8Array(0)
      state.retained = []
      state.chunks = []
      stable.children = []
      stable.fragments = []
      stable.values = []
      blocks = []
      return current()
    },
  }
  return session
}
