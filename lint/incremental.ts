import { type DocumentNode } from '../src/ast.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { ByteCursor } from '../src/positions.ts'
import { type LintOptions } from './types.ts'
import { lint, lintPreparedWithReuse, prepareLint, type PreparedLint } from './lint.ts'
import { LINE_NUMBER_MESSAGES, RULE_SCOPES } from './rule-scopes.ts'

const scopesByCode: Readonly<Record<string, typeof RULE_SCOPES[keyof typeof RULE_SCOPES] | undefined>> = RULE_SCOPES
const lineNumberMessages: ReadonlySet<string> = LINE_NUMBER_MESSAGES

interface BlockCache {
  text: string
  body: string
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
  prepared: PreparedLint
  diagnostics: Diagnostic[]
}

/** A document's lint cache; callers keep one session per document and call reset when external inputs change. */
export class IncrementalLintSession {
  readonly #options: LintOptions
  #blocks: BlockCache[] = []
  #diagnostics: Diagnostic[] | undefined
  #parseDiagnostics: Diagnostic[] = []

  constructor(options: LintOptions = {}) { this.#options = options }

  reset(): void {
    this.#blocks = []
    this.#diagnostics = undefined
    this.#parseDiagnostics = []
  }

  analyze(source: string): IncrementalLintResult {
    const prepared = prepareLint(source, this.#options)
    const blocks = blockRecords(source, prepared.document)
    const fast = this.#diagnostics === undefined || this.#options.includes !== undefined
      || this.#options.extensions !== undefined || blocks[0]?.type === 'frontmatter' ? undefined
      : unchangedGlobalFacts(this.#blocks, blocks, this.#diagnostics, this.#parseDiagnostics, prepared, this.#options)
    if (fast !== undefined) {
      cacheFindings(blocks, shiftedFindings(this.#blocks, blocks, fast.matches))
      for (const [index, before] of fast.matches) blocks[index]!.reusable &&= this.#blocks[before]!.reusable
      this.#blocks = blocks
      this.#diagnostics = fast.diagnostics.map(copyDiagnostic)
      this.#parseDiagnostics = prepared.diagnostics.map(copyDiagnostic)
      return { prepared, diagnostics: fast.diagnostics }
    }
    const matches = reusableBlocks(this.#blocks, blocks)
    const unchanged = new Set(matches.keys())
    const cached = shiftedFindings(this.#blocks, blocks, matches)
    const diagnostics = lintPreparedWithReuse(prepared, {
      unchanged, cached,
      capture: (entries) => cacheFindings(blocks, entries),
    })
    this.#blocks = blocks
    this.#diagnostics = diagnostics.map(copyDiagnostic)
    this.#parseDiagnostics = prepared.diagnostics.map(copyDiagnostic)
    return { prepared, diagnostics }
  }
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
    return { text, body, tree: dependsOnOtherBlocks ? JSON.stringify(node).replace(/,?"pos":\{[^{}]*\}/g, '') : node.type,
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
