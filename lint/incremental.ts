import { cloneTree, forEachSlot, type DocumentNode, type Node } from '../src/ast.ts'
import { parse } from '../src/api.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type SourceLayout } from '../src/layout.ts'
import { ByteCursor, utf8Length } from '../src/positions.ts'
import { type LintOptions } from './types.ts'
import { parseOptions } from './parse-options.ts'
import { CarveOptionError, readOptions } from '../src/options.ts'
import { includeSettings } from '../src/include-settings.ts'
import { lint, lintPreparedWithReuse, validateOptions, prepareLint, preparedLayout, preparedLintTree,
  reusedPreparedLint, type PreparedLint } from './lint.ts'
import { LINE_NUMBER_MESSAGES, RULE_SCOPES } from './rule-scopes.ts'

const scopesByCode: Readonly<Record<string, typeof RULE_SCOPES[keyof typeof RULE_SCOPES] | undefined>> = RULE_SCOPES
const lineNumberMessages: ReadonlySet<string> = LINE_NUMBER_MESSAGES

interface BlockCache {
  text: string
  body: string
  /** What stands behind the block, with the indent of the next one. */
  separator: string
  tree: string
  type: DocumentNode['children'][number]['type']
  start: number
  end: number
  startLine: number
  findings: Diagnostic[]
  reusable: boolean
  plainText: boolean
}

export interface IncrementalLintResult {
  readonly prepared: PreparedLint
  readonly diagnostics: Diagnostic[]
}

/** A document's lint cache: keep one session per document and call `reset` when an external input changes. */
export interface IncrementalLintSession {
  /** The findings of `lint` on `source` with the session's options, reusing the work of the previous call. */
  analyze(source: string): IncrementalLintResult
  /** Drops the cached work, so the next `analyze` lints from scratch. */
  reset(): void
}

/**
 * Refuses options `lint` refuses with `CarveOptionError`. The session copies the options record, its lists and an include
 * config; extension definitions and resolvers are host code and are used as given.
 */
export function createIncrementalLintSession(options: LintOptions = {}): IncrementalLintSession {
  validateOptions(options)
  readOptions(parseOptions(options), 'parse')
  includeSettings(options.includes, (reason) => new CarveOptionError('includes', reason))
  return new IncrementalLintCache(ownOptions(options))
}

function ownOptions(options: LintOptions): LintOptions {
  const own: LintOptions = { ...options }
  if (options.rules !== undefined) own.rules = { ...options.rules }
  if (options.platforms !== undefined) own.platforms = [...options.platforms]
  if (options.extensions !== undefined) own.extensions = [...options.extensions]
  if (typeof options.includes === 'object' && options.includes !== null) own.includes = { ...options.includes }
  return own
}

class IncrementalLintCache implements IncrementalLintSession {
  readonly #options: LintOptions
  #blocks: BlockCache[] = []
  #diagnostics: Diagnostic[] | undefined
  #parseDiagnostics: Diagnostic[] = []
  #prepared: PreparedLint | undefined
  #source: string | undefined

  constructor(options: LintOptions = {}) { this.#options = options }

  reset(): void {
    this.#blocks = []
    this.#diagnostics = undefined
    this.#parseDiagnostics = []
    this.#prepared = undefined
    this.#source = undefined
  }

  analyze(source: string): IncrementalLintResult {
    const reused = this.#reusePreparation(source)
    if (reused !== undefined) return reused
    const prepared = prepareLint(source, this.#options)
    const blocks = blockRecords(source, preparedLintTree(prepared))
    const fast = this.#diagnostics === undefined || this.#options.includes !== undefined
      || this.#options.extensions !== undefined || blocks[0]?.type === 'frontmatter' ? undefined
      : unchangedGlobalFacts(this.#blocks, blocks, this.#diagnostics, this.#parseDiagnostics, prepared, this.#options)
    if (fast !== undefined) return this.#acceptFast(source, prepared, blocks, fast)
    const matches = reusableBlocks(this.#blocks, blocks)
    const unchanged = new Set(matches.keys())
    const cached = shiftedFindings(this.#blocks, blocks, matches)
    const { diagnostics } = lintPreparedWithReuse(prepared, {
      unchanged, cached,
      capture: (entries) => cacheFindings(blocks, entries),
    })
    this.#blocks = blocks
    this.#diagnostics = diagnostics.map(copyDiagnostic)
    this.#parseDiagnostics = prepared.diagnostics.map(copyDiagnostic)
    this.#prepared = prepared
    this.#source = source
    return { prepared, diagnostics }
  }

  #reusePreparation(source: string): IncrementalLintResult | undefined {
    if (this.#options.includes !== undefined || this.#options.extensions !== undefined ||
      this.#prepared === undefined || this.#source === undefined || this.#diagnostics === undefined) return undefined
    const layout = preparedLayout(this.#prepared)
    if (layout === undefined) return undefined
    const patch = patchPlainParagraph(this.#source, source, this.#prepared.document, layout, this.#blocks)
    if (patch === undefined) return undefined
    const diagnostics = this.#parseDiagnostics.map((entry) => shiftDiagnostic(entry, patch.after, patch.delta))
    const candidate: PreparedLint = { document: patch.document, diagnostics,
      suppressedDiagnostics: this.#prepared.suppressedDiagnostics }
    const blocks = blockRecords(source, patch.document)
    const fast = unchangedGlobalFacts(this.#blocks, blocks, this.#diagnostics,
      this.#parseDiagnostics, candidate, this.#options)
    if (fast === undefined) return undefined
    const prepared = reusedPreparedLint(source, this.#options, patch.document, patch.layout, diagnostics,
      fast.diagnostics, this.#prepared.suppressedDiagnostics)
    return this.#acceptFast(source, prepared, blocks, fast)
  }

  #acceptFast(source: string, prepared: PreparedLint, blocks: BlockCache[], fast: FastResult): IncrementalLintResult {
    cacheFindings(blocks, shiftedFindings(this.#blocks, blocks, fast.matches))
    for (const [index, before] of fast.matches) blocks[index]!.reusable &&= this.#blocks[before]!.reusable
    this.#blocks = blocks
    this.#diagnostics = fast.diagnostics.map(copyDiagnostic)
    this.#parseDiagnostics = prepared.diagnostics.map(copyDiagnostic)
    this.#prepared = prepared
    this.#source = source
    return { prepared, diagnostics: fast.diagnostics }
  }
}

interface PlainPatch {
  document: DocumentNode
  layout: SourceLayout
  after: number
  delta: number
}

/** A one-line text block can be reparsed alone; no other block's parse facts change. */
function patchPlainParagraph(before: string, after: string, document: DocumentNode, layout: SourceLayout,
  blocks: readonly BlockCache[]): PlainPatch | undefined {
  if (!reusableDocument(before, after, layout.source, blocks[0]?.type, document.extensions?.length)) return undefined
  const { head, oldTail } = changedSpan(before, after)
  const cursor = new ByteCursor(before)
  for (const [index, block] of blocks.entries()) {
    if (!block.plainText) continue
    const from = cursor.stringOffset(block.start)
    const to = cursor.stringOffset(block.end)
    if (head < from || oldTail > to) continue
    const newTo = to + after.length - before.length
    const body = after.slice(from, newTo)
    const node = document.children[index]
    if (!plainParagraphAfter(node, block.body, body)) return undefined
    return shiftedPlainTree(after, document, layout, index, block.end, utf8Length(body) - utf8Length(block.body), body)
  }
  return undefined
}

function reusableDocument(before: string, after: string, layoutSource: string, first: BlockCache['type'] | undefined,
  extensions: number | undefined): boolean {
  return before !== after && layoutSource === before && first !== 'frontmatter' && !before.includes('*[') && !extensions
}

function changedSpan(before: string, after: string): { head: number, oldTail: number } {
  let head = 0
  const limit = Math.min(before.length, after.length)
  while (head < limit && before.charCodeAt(head) === after.charCodeAt(head)) head++
  let oldTail = before.length
  let newTail = after.length
  while (oldTail > head && newTail > head && before.charCodeAt(oldTail - 1) === after.charCodeAt(newTail - 1)) {
    oldTail--
    newTail--
  }
  return { head, oldTail }
}

function plainParagraphAfter(node: Node | undefined, previous: string, body: string): boolean {
  if (node?.type !== 'paragraph' || node.children.length !== 1 || node.children[0]?.type !== 'text' ||
    node.children[0].value !== previous || !safeProse(body) || /[\r\n\uD800-\uDFFF]/u.test(body)) return false
  const parsed = parse(body)
  const candidate = parsed.children[0]
  return parsed.children.length === 1 && candidate?.type === 'paragraph' && candidate.children.length === 1 &&
    candidate.children[0]?.type === 'text' && candidate.children[0].value === body
}

function shiftedPlainTree(source: string, document: DocumentNode, layout: SourceLayout, index: number,
  after: number, delta: number, body: string): PlainPatch {
  const children = document.children.slice()
  const original = children[index]
  if (original === undefined) throw new Error('plain paragraph is missing')
  const changed = cloneTree(original)
  if (changed.type !== 'paragraph' || changed.children[0]?.type !== 'text') throw new Error('plain paragraph changed type')
  const columns = [...body].length - [...changed.children[0].value].length
  changed.children[0].value = body
  for (const node of [changed, changed.children[0]]) {
    if (node.pos !== undefined) {
      node.pos.endOffset += delta
      node.pos.endColumn += columns
    }
  }
  children[index] = changed
  for (let at = index + 1; at < children.length; at++) {
    const old = children[at]
    if (old === undefined) throw new Error('following block is missing')
    const shifted = cloneTree(old)
    shiftNode(shifted, delta)
    children[at] = shifted
  }
  const next: DocumentNode = { ...document, children,
    ...(document.srcByteLength === undefined ? {} : { srcByteLength: document.srcByteLength + delta }) }
  const nodes = layout.nodes.map((entry) => {
    if (entry.path === '') return { ...entry, endOffset: entry.endOffset + delta }
    const top = /^\/children\/(\d+)(?:\/|$)/u.exec(entry.path)
    const at = top === null ? -1 : Number(top[1])
    if (at < index) return entry
    return at === index ? { ...entry, endOffset: entry.endOffset + delta }
      : { ...entry, startOffset: entry.startOffset + delta, endOffset: entry.endOffset + delta }
  })
  return { document: next, layout: { ...layout, source, nodes }, after, delta }
}

function shiftNode(node: Node, delta: number): void {
  if (node.pos !== undefined) {
    node.pos.startOffset += delta
    node.pos.endOffset += delta
  }
  for (const segment of node.segments ?? []) {
    segment.startOffset += delta
    segment.endOffset += delta
  }
  forEachSlot(node, (nodes) => { for (const child of nodes) shiftNode(child, delta) })
}

function blockRecords(source: string, document: DocumentNode): BlockCache[] {
  const cursor = new ByteCursor(source)
  const abbreviationDefinitions = source.includes('*[')
  return document.children.map((node, index) => {
    const start = node.pos?.startOffset ?? 0
    const end = node.pos?.endOffset ?? start
    const from = cursor.stringOffset(start)
    const to = cursor.stringOffset(end)
    const next = document.children[index + 1]?.pos?.startOffset
    const separator = source.slice(to, next === undefined ? source.length : cursor.stringOffset(next))
    const text = (index === 0 ? source.slice(0, from) : '') + source.slice(from, to) + separator
    // A reference or snippet can change the resolved tree without changing this block's source.
    const dependsOnOtherBlocks = abbreviationDefinitions || /\[[^\]]+\](?!\()|\{\{/.test(text)
    const body = source.slice(from, to)
    return { text, body, separator, tree: dependsOnOtherBlocks ? JSON.stringify(node).replace(/,?"pos":\{[^{}]*\}/g, '') : node.type,
      type: node.type,
      start, end, startLine: node.pos?.startLine ?? 1, findings: [], reusable: true,
      plainText: plainTextBlock(node) }
  })
}

function plainTextBlock(node: DocumentNode['children'][number]): boolean {
  return node.type === 'paragraph' && node.children.length === 1 && node.children[0]?.type === 'text'
    && node.attrs === undefined && node.lang === undefined && node.dir === undefined
    && node.pos?.startLine === node.pos?.endLine
}

// Every document-wide rule that reads prose needs one of these source tokens or a non-text AST node.
const DOCUMENT_TOKENS = /[{}\[\]<>@#:%\\|^~*$\r\n]/u

interface FastResult {
  diagnostics: Diagnostic[]
  matches: Map<number, number>
}

/** A text-only block contributes no definitions, identifiers, links, or suppression controls. */
function unchangedGlobalFacts(previous: readonly BlockCache[], next: readonly BlockCache[], diagnostics: readonly Diagnostic[],
  parseDiagnostics: readonly Diagnostic[], prepared: PreparedLint, options: LintOptions): FastResult | undefined {
  const changed = oneChangedBlock(previous, next)
  if (changed === undefined) return undefined
  const { before, after, matches } = changed
  if (!safePlainChange(before, after)) return undefined
  // A local finding could depend on the exact prose or a neighbor. Recheck it through the ordinary path.
  if (diagnostics.some((entry) => intersects(entry, before.start, before.end)) || lint(after.body, options).length > 0) return undefined
  const delta = after.end - before.end
  const shiftedParse = parseDiagnostics.map((entry) => shiftDiagnostic(entry, before.end, delta))
  if (JSON.stringify(shiftedParse) !== JSON.stringify(prepared.diagnostics)) return undefined
  return { matches, diagnostics: diagnostics.map((entry) => shiftDiagnostic(entry, before.end, delta)) }
}

function oneChangedBlock(previous: readonly BlockCache[], next: readonly BlockCache[]):
  { before: BlockCache, after: BlockCache, matches: Map<number, number> } | undefined {
  if (previous.length !== next.length) return undefined
  const matches = new Map<number, number>()
  let edited = -1
  for (let index = 0; index < next.length; index++) {
    const before = previous[index]!
    const after = next[index]!
    if (before.text === after.text && before.tree === after.tree) matches.set(index, index)
    else if (edited < 0) edited = index
    else return undefined
  }
  return edited < 0 ? undefined : { before: previous[edited]!, after: next[edited]!, matches }
}

function safePlainChange(before: BlockCache, after: BlockCache): boolean {
  return before.plainText && after.plainText && before.start === after.start && before.startLine === after.startLine
    && before.separator === after.separator && before.body.endsWith('+') === after.body.endsWith('+')
    && safeProse(before.body) && safeProse(after.body)
}

function safeProse(body: string): boolean {
  return body.length > 0 && !/^\s/u.test(body) && !/[^\S ]/u.test(body) && !DOCUMENT_TOKENS.test(body)
}

function intersects(entry: Diagnostic, start: number, end: number): boolean {
  const range = entry.range
  return range !== undefined && range.startOffset <= end && range.endOffset >= start
}

function copyDiagnostic(entry: Diagnostic): Diagnostic {
  return { ...entry, ...(entry.range === undefined ? {} : { range: { ...entry.range } }) }
}

function shiftDiagnostic(entry: Diagnostic, after: number, delta: number): Diagnostic {
  const copy = copyDiagnostic(entry)
  if (copy.range !== undefined && copy.range.startOffset >= after) {
    copy.range.startOffset += delta
    copy.range.endOffset += delta
  }
  return copy
}

/** Match only the unchanged prefix and suffix; the middle can contain inserted or removed blocks. */
function reusableBlocks(previous: readonly BlockCache[], next: readonly BlockCache[]): Map<number, number> {
  const matches = new Map<number, number>()
  let head = 0
  while (head < previous.length && head < next.length) {
    const before = previous[head]
    const after = next[head]
    if (before === undefined || after === undefined || !same(before, after)) break
    matches.set(head, head)
    head++
  }
  let oldTail = previous.length - 1
  let newTail = next.length - 1
  while (oldTail >= head && newTail >= head) {
    const before = previous[oldTail]
    const after = next[newTail]
    if (before === undefined || after === undefined || !same(before, after)) break
    matches.set(newTail--, oldTail--)
  }
  if (head === previous.length && head === next.length) return matches
  // A changed first block can switch on all upgrade rules for the document.
  if (head === 0 && previous.length > 0) return new Map()
  removeNeighbors(matches, next, head, newTail)
  removeShiftedLineMessages(matches, previous, next)
  return matches
}

function removeNeighbors(matches: Map<number, number>, next: readonly BlockCache[], head: number, newTail: number): void {
  // A neighbor rule can read across the first or last changed block boundary.
  for (const index of [head - 1, newTail + 1]) matches.delete(index)
  const changed = next.map((_block, index) => index).filter((index) => !matches.has(index))
  for (const index of changed) {
    for (const direction of [-1, 1]) {
      let neighbor = index + direction
      while (next[neighbor]?.type === 'comment') {
        matches.delete(neighbor)
        neighbor += direction
      }
      if (neighbor >= 0 && neighbor < next.length) matches.delete(neighbor)
    }
  }
}

function removeShiftedLineMessages(matches: Map<number, number>, previous: readonly BlockCache[], next: readonly BlockCache[]): void {
  for (const [index, before] of matches) {
    const old = previous[before]
    const current = next[index]
    if (old === undefined || current === undefined) continue
    if (old.startLine !== current.startLine && old.findings.some((entry) =>
      lineNumberMessages.has(entry.code))) {
      matches.delete(index)
    }
  }
}

function same(left: BlockCache, right: BlockCache): boolean {
  return left.reusable && left.text === right.text && left.tree === right.tree
}

function shiftedFindings(previous: readonly BlockCache[], next: readonly BlockCache[], matches: Map<number, number>): Diagnostic[] {
  const output: Diagnostic[] = []
  for (const [index, before] of matches) {
    const old = previous[before]
    const current = next[index]
    if (old === undefined || current === undefined) continue
    const delta = current.start - old.start
    for (const entry of old.findings) {
      if (entry.path === undefined || entry.range === undefined) continue
      output.push({ ...entry,
        path: entry.path.replace(/^\/children\/\d+/, `/children/${index}`),
        range: { startOffset: entry.range.startOffset + delta, endOffset: entry.range.endOffset + delta } })
    }
  }
  return output
}

function cacheFindings(blocks: BlockCache[], entries: readonly Diagnostic[]): void {
  for (const entry of entries) {
    if (entry.channel !== 'lint' || entry.path === undefined || entry.range === undefined) continue
    if (entry.code === 'snippet-definition-id' || entry.code === 'snippet-in-heading-id') continue
    const scope = scopesByCode[entry.code]
    if (scope === undefined || scope === 'document') continue
    const index = /^\/children\/(\d+)(?:\/|$)/.exec(entry.path)?.[1]
    if (index === undefined) continue
    const block = blocks[Number(index)]
    if (block === undefined) continue
    if (entry.range.startOffset < block.start || entry.range.endOffset > block.end) {
      block.reusable = false
      continue
    }
    block.findings.push({ ...entry, range: { ...entry.range } })
  }
}
