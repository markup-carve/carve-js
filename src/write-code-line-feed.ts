// C2-W-016 and C2-W-117: a supplied code value can lose a later line to a block opener.
// Retry only a reported value, and keep each line feed that the reader can still spell.
import { pushAll } from './arrays.ts'
import { CODE_INTERRUPT, CODE_MARK, INITIAL_CODE_RUN, ORDERED_INTERRUPT } from './write-tables.ts'
import { nodeAtPointer } from './annotation-text.ts'
import { childNodes, cloneTree, type DocumentNode, type Node } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import { inDocumentOrder, placeAt, type Diagnostic } from './diagnostics.ts'
import { codeSpan, joinBlankLines } from './write-code-span.ts'
import type { WriteOutput, WriterStats } from './write.ts'

type Written = { output: WriteOutput, stats: WriterStats }
interface CodeRepair { path: string, value: string, entry: Diagnostic }
type ProbeContainer = 'list' | 'quote' | 'plain'

function valuePath(entry: Diagnostic): string | null {
  return entry.code === 'field-unspellable' && entry.path?.endsWith('/value') === true
    ? entry.path : null
}

function valueLossPaths(output: WriteOutput): Set<string> {
  const paths = new Set<string>()
  for (const entry of output.diagnostics) {
    if (entry.code === 'field-unspellable' && entry.path !== undefined) paths.add(entry.path)
  }
  return paths
}

function codeAt(document: DocumentNode, path: string) {
  const node = nodeAtPointer(document, path.slice(0, -'/value'.length))
  return node?.type === 'code' ? node : null
}

function containerOf(document: DocumentNode, path: string): ProbeContainer {
  let pointer = path.slice(0, -'/value'.length)
  while (pointer.length > 0) {
    pointer = pointer.slice(0, pointer.lastIndexOf('/'))
    const type = nodeAtPointer(document, pointer)?.type
    if (type === 'list') return 'list'
    if (type === 'block_quote') return 'quote'
  }
  return 'plain'
}

/** Probe a continuation in the code node's block context. */
function probeSource(sourceLine: string, run: string, container: ProbeContainer, nonFinal: boolean): string {
  const prefix = container === 'list' ? '  ' : container === 'quote' ? '> ' : ''
  const continuation = nonFinal ? `\n${prefix}q` : ''
  const start = container === 'list' ? `- x ${run}a` : container === 'quote' ? `> x ${run}a` : `x ${run}a`
  return `${start}\n${prefix}${sourceLine}${continuation}${run}\n`
}

function spellsLine(valueLine: string, sourceLine: string, run: string, container: ProbeContainer,
  nonFinal: boolean): boolean {
  const parsed = buildSource(probeSource(sourceLine, run, container, nonFinal), false).document.children[0]
  const paragraph = parsed?.type === 'list' ? parsed.children[0]?.children[0]
    : parsed?.type === 'block_quote' ? parsed.children[0] : parsed
  if (paragraph?.type !== 'paragraph') return false
  const code = paragraph.children.find(node => node.type === 'code')
  return code?.type === 'code' && code.value === `a\n${valueLine}${nonFinal ? '\nq' : ''}`
}

/** Probe each later line once, then reconsider lines made safe by a later join. */
class CodeValueRepair {
  private readonly valueLines: string[]
  private readonly sourceLines: string[]
  private readonly run: string
  private readonly separators: string[]
  private readonly container: ProbeContainer
  private readonly shifted = new Set<number>()

  constructor(value: string, container: ProbeContainer) {
    this.container = container
    this.valueLines = value.split('\n')
    this.sourceLines = codeSpan(value).split('\n')
    this.run = INITIAL_CODE_RUN.exec(this.sourceLines[0] ?? '')?.[0] ?? CODE_MARK
    this.separators = Array<string>(this.valueLines.length - 1).fill('\n')
  }

  nearest(): string {
    this.markUnsafe()
    this.shiftBreaks()
    this.recheck()
    return this.valueLines.map((line, at) => line + (this.separators[at] ?? '')).join('')
  }

  private shiftBreaks(): void {
    for (let at = 0; at < this.separators.length - 1; at++) {
      if (this.separators[at] !== ' ' || this.separators[at + 1] !== '\n') continue
      // A nonempty preceding line may make another continuation unsafe after the swap.
      if (this.valueLines[at] !== '') continue
      if (/[ \t\r]$/u.test(this.valueLines[at] ?? '')) continue
      const joined = `${this.valueLines[at + 1]} ${this.valueLines[at + 2]}`
      const sourceLine = `${joined}${at + 2 === this.valueLines.length - 1 && joined.endsWith(CODE_MARK) ? ' ' : ''}`
      if (spellsLine(joined, sourceLine, this.run, this.container, at + 2 < this.valueLines.length - 1)) {
        this.separators[at] = '\n'
        this.separators[at + 1] = ' '
        this.shifted.add(at + 1)
      }
    }
  }

  private markUnsafe(): void {
    let orderedBefore = false
    for (let at = 1; at < this.valueLines.length; at++) {
      const line = this.valueLines[at] ?? ''
      const before = this.valueLines[at - 1] ?? ''
      const ordered = ORDERED_INTERRUPT.test(line)
      const sourceLine = this.sourceLines[at] ?? ''
      const content = sourceLine.endsWith(this.run) ? sourceLine.slice(0, -this.run.length) : sourceLine
      const spells = spellsLine(line, content, this.run, this.container, at < this.valueLines.length - 1)
      const losesLineEnd = /[ \t\r]$/u.test(before) || (at > 1 && /^[ \t]*$/u.test(before))
      if (!spells || losesLineEnd || (this.container === 'list' && orderedBefore && ordered)) {
        this.separators[at - 1] = ' '
      }
      orderedBefore = ordered && this.separators[at - 1] === ' '
    }
  }

  private recheck(): void {
    for (let at = this.valueLines.length - 2; at >= 0; at--) {
      if (this.shifted.has(at) || this.keepSpace(at)) continue
      let nextLine = this.valueLines[at + 1] ?? ''
      let following = at + 1
      for (; following < this.separators.length && this.separators[following] === ' '; following++) {
        nextLine += ' ' + (this.valueLines[following + 1] ?? '')
      }
      const sourceLine = `${nextLine}${following === this.separators.length && nextLine.endsWith(CODE_MARK) ? ' ' : ''}`
      if (spellsLine(nextLine, sourceLine, this.run, this.container, following < this.separators.length)) {
        this.separators[at] = '\n'
      }
    }
  }

  private keepSpace(at: number): boolean {
    const next = this.valueLines[at + 1] ?? ''
    return this.separators[at] !== ' ' || /[ \t\r]$/u.test(this.valueLines[at] ?? '') ||
      (this.container === 'list' && ORDERED_INTERRUPT.test(next)) ||
      CODE_INTERRUPT.test(next) || /^[ \t]{4}/u.test(next)
  }
}

function repairsOf(document: DocumentNode, diagnostics: readonly Diagnostic[]): CodeRepair[] {
  const repairs: CodeRepair[] = []
  for (const entry of diagnostics) {
    const path = valuePath(entry)
    const value = path === null ? null : codeAt(document, path)?.value
    if (path !== null && value?.includes('\n') === true) repairs.push({ path, value, entry })
  }
  return repairs
}

/** Index the code in paragraph fragments once per block container. A split can shift
 * every later paragraph, and adjacent text can coalesce before an intact wrapper. */
interface Occurrence {
  code: Extract<Node, { type: 'code' }>
  paragraph: Extract<Node, { type: 'paragraph' }>
  block: number
  inline: number
}

function occurrences(parent: Node): Occurrence[] {
  const found: Occurrence[] = []
  childNodes(parent).forEach((paragraph, block) => {
    if (paragraph.type !== 'paragraph') return
    paragraph.children.forEach((root, inline) => {
      const visit = (node: Node): void => {
        if (node.type === 'code') found.push({ code: node, paragraph, block, inline })
        else childNodes(node).forEach(visit)
      }
      visit(root)
    })
  })
  return found
}

function interruptedIndex(before: Occurrence, after: Occurrence): number | null {
  const wrapper = before.paragraph.children[before.inline]
  if (wrapper === undefined || wrapper.type === 'code') return null
  if (after.paragraph.children[after.inline]?.type === 'code') return before.inline
  if (after.paragraph.children[after.inline]?.type !== wrapper.type) return null
  const next = before.paragraph.children[before.inline + 1]
  return next !== undefined && next.type !== 'text' && after.paragraph.children[after.inline + 1]?.type === 'text'
    ? before.inline + 1 : null
}

class SplitParagraphs {
  private readonly indexed = new Set<string>()
  private readonly displaced = new Map<Node, string>()
  private readonly losses = new Map<string, Diagnostic>()
  private readonly replaced = new Set<string>()

  private readonly document: DocumentNode
  private readonly readback: DocumentNode

  constructor(document: DocumentNode, readback: DocumentNode) {
    this.document = document
    this.readback = readback
  }

  match(repair: CodeRepair): boolean {
    const code = codeAt(this.document, repair.path)
    if (code === null) return false
    let path = repair.path.slice(0, -6)
    while (path.includes('/children/')) {
      path = path.slice(0, path.lastIndexOf('/children/'))
      if (nodeAtPointer(this.document, path)?.type !== 'paragraph') continue
      const parent = path.slice(0, path.lastIndexOf('/children/'))
      if (!this.indexed.has(parent)) this.index(parent)
      const lost = this.displaced.get(code)
      if (lost === undefined) return false
      this.replaced.add(parent)
      this.replaced.add(path)
      this.replaced.add(lost)
      if (!this.losses.has(lost)) this.report(lost)
      return true
    }
    return false
  }

  private index(path: string): void {
    this.indexed.add(path)
    const expected = nodeAtPointer(this.document, path)
    const actual = nodeAtPointer(this.readback, path)
    if (expected === null || actual?.type !== expected.type || childNodes(actual).length <= childNodes(expected).length) return
    const before = occurrences(expected)
    const after = occurrences(actual)
    if (before.length !== after.length) return
    before.forEach((item, ordinal) => {
      const match = after[ordinal]
      if (match === undefined || match.code.value !== item.code.value || match.block < item.block) return
      const at = interruptedIndex(item, match)
      if (at !== null) this.displaced.set(item.code, `${path}/children/${item.block}/children/${at}`)
    })
  }

  private report(path: string): void {
    const node = nodeAtPointer(this.document, path)
    if (node === null) throw new Error(`Missing interrupted inline at ${path}`)
    const entry: Diagnostic = { code: 'structure-unspellable', severity: 'warning', channel: 'render-loss',
      message: `Carve source cannot spell a ${node.type} node here` }
    placeAt(entry, node, { pointer: path, ordinal: 0, file: undefined, includedBy: [] }, '')
    this.losses.set(path, entry)
  }

  reconcile(output: WriteOutput, spelled: Set<string>): WriteOutput {
    const kept = output.diagnostics.filter(entry => !spelled.has(entry.path ?? '') &&
      !(entry.code === 'structure-unspellable' && entry.path !== undefined && this.replaced.has(entry.path)))
    return { ...output, diagnostics: inDocumentOrder(this.document, [...kept, ...this.losses.values()]) }
  }
}

/** A value that reads back unchanged did not incur a field loss, even if a surrounding block did. */
function dropSpelledCodeLosses(document: DocumentNode, output: WriteOutput): WriteOutput {
  const repairs = repairsOf(document, output.diagnostics)
  if (repairs.length === 0) return output
  const readback = buildSource(output.source, false).document
  const spelled = new Set<string>()
  const fragments = new SplitParagraphs(document, readback)
  for (const repair of repairs) {
    if (codeAt(readback, repair.path)?.value === repair.value || fragments.match(repair)) spelled.add(repair.path)
  }
  return spelled.size === 0 ? output : fragments.reconcile(output, spelled)
}

function setValue(document: DocumentNode, repair: CodeRepair, value: string): void {
  const node = codeAt(document, repair.path)
  if (node === null) throw new Error(`Missing code node at ${repair.path}`)
  node.value = value
}

function hasRefusal(output: WriteOutput): boolean {
  return output.diagnostics.some(entry => entry.code === 'writer-refused')
}

function unresolvedRepairs(document: DocumentNode, output: WriteOutput, repairs: readonly CodeRepair[],
  expected: (value: string) => string = value => value): CodeRepair[] {
  const losses = valueLossPaths(output)
  const flagged = repairs.filter(repair => losses.has(repair.path))
  if (flagged.length === 0) return []
  const readback = buildSource(output.source, false).document
  return flagged.filter(repair => {
    const value = codeAt(document, repair.path)?.value
    return value === undefined || codeAt(readback, repair.path)?.value !== expected(value)
  })
}

/** C2-I-016: a space between a run and a backtick at the edge of the value is padding, so the span gives it back without. */
function withoutPadding(value: string): string {
  return value.replace(/^ (?=`)/u, '').replace(/(?<=`) $/u, '')
}

function finalBreakValue(value: string): string {
  const last = value.lastIndexOf('\n')
  return last < 0 ? value : `${value.slice(0, last).replace(/\n/gu, ' ')}${value.slice(last)}`
}

function firstBreakValue(value: string): string {
  const first = value.indexOf('\n')
  return first < 0 ? value : `${value.slice(0, first + 1)}${value.slice(first + 1).replace(/\n/gu, ' ')}`
}

/** Tried in this order where the nearest value does not read back exactly. */
const JOINED_VALUES: readonly ((value: string) => string)[] =
  [firstBreakValue, finalBreakValue, value => value.replace(/\n/gu, ' ')]

class CodeRepairFallback {
  private readonly candidate: DocumentNode
  private current: Written
  private readonly write: (tree: DocumentNode) => Written
  /** The nearest value of each repair by its path. */
  private readonly nearest: ReadonlyMap<string, string>

  constructor(candidate: DocumentNode, nearest: ReadonlyMap<string, string>, write: (tree: DocumentNode) => Written) {
    this.candidate = candidate
    this.nearest = nearest
    this.write = write
    this.current = write(candidate)
  }

  run(repairs: readonly CodeRepair[]): { current: Written, unresolved: CodeRepair[] } | null {
    if (hasRefusal(this.current.output)) return null
    let unresolved = this.unresolved(repairs)
    for (const valueOf of JOINED_VALUES) {
      unresolved = this.retry(unresolved, repair => valueOf(joinBlankLines(repair.value)))
    }
    // The space at an edge is lost beside a backtick, which still keeps the span and its other characters.
    unresolved = this.retry(unresolved, repair => this.nearest.get(repair.path) ?? repair.value, withoutPadding)
    if (hasRefusal(this.current.output)) return null
    if (unresolved.length > 0) this.apply(unresolved, repair => repair.value)
    return { current: this.current, unresolved }
  }

  /** Writes other values for `repairs`, and returns those that still do not read back as `expected`. */
  private retry(repairs: CodeRepair[], valueOf: (repair: CodeRepair) => string,
    expected?: (value: string) => string): CodeRepair[] {
    if (repairs.length === 0) return repairs
    this.apply(repairs, valueOf)
    return hasRefusal(this.current.output) ? repairs : this.unresolved(repairs, expected)
  }

  private unresolved(repairs: readonly CodeRepair[], expected?: (value: string) => string): CodeRepair[] {
    return unresolvedRepairs(this.candidate, this.current.output, repairs, expected)
  }

  private apply(repairs: readonly CodeRepair[], valueOf: (repair: CodeRepair) => string): void {
    for (const repair of repairs) setValue(this.candidate, repair, valueOf(repair))
    this.current = this.write(this.candidate)
  }
}

export function combineStats(passes: readonly WriterStats[]): WriterStats {
  const stats: WriterStats = { planned: 0, repaired: 0, differences: [], reasons: new Map(),
    samples: new Map(), parses: 0, work: [] }
  for (const pass of passes) {
    stats.planned += pass.planned
    stats.repaired += pass.repaired
    stats.parses += pass.parses
    pushAll(stats.differences, pass.differences)
    pushAll(stats.work, pass.work)
    for (const [reason, count] of pass.reasons) stats.reasons.set(reason, (stats.reasons.get(reason) ?? 0) + count)
    for (const [reason, sample] of pass.samples) if (!stats.samples.has(reason)) stats.samples.set(reason, sample)
  }
  const droppedLosses = passes[passes.length - 1]?.droppedLosses
  if (droppedLosses !== undefined) stats.droppedLosses = droppedLosses
  const leftOut = passes[passes.length - 1]?.leftOut
  if (leftOut !== undefined) stats.leftOut = leftOut
  stats.unsettledLint = passes.some((pass) => pass.unsettledLint === true)
  stats.joinedTexts = passes.flatMap((pass) => pass.joinedTexts ?? [])
  return stats
}

/** Use the fewest substitutions that keep the code node in the written tree. */
export function repairCodeLineFeeds(document: DocumentNode, first: Written, enabled: boolean, check: boolean,
  write: (tree: DocumentNode) => Written): Written {
  if (!enabled || !check) return first
  const checkedFirst = { ...first, output: dropSpelledCodeLosses(document, first.output) }
  const repairs = repairsOf(document, checkedFirst.output.diagnostics)
  if (repairs.length === 0) return checkedFirst
  const candidate = cloneTree(document)
  const nearest = new Map(repairs.map(repair => [repair.path,
    new CodeValueRepair(joinBlankLines(repair.value), containerOf(document, repair.path)).nearest()]))
  for (const repair of repairs) setValue(candidate, repair, nearest.get(repair.path) ?? repair.value)
  const passes = [first.stats]
  const trackedWrite = (tree: DocumentNode): Written => {
    const written = write(tree)
    passes.push(written.stats)
    return written
  }
  const outcome = new CodeRepairFallback(candidate, nearest, trackedWrite).run(repairs)
  if (outcome === null) return checkedFirst
  const { current, unresolved } = outcome
  const unresolvedPaths = new Set(unresolved.map(repair => repair.path))
  const retained = repairs.filter(repair => codeAt(candidate, repair.path)?.value !== repair.value &&
    !unresolvedPaths.has(repair.path))
  if (retained.length === 0) return checkedFirst
  const checkedCurrent = dropSpelledCodeLosses(document, current.output)
  const losses = valueLossPaths(checkedCurrent)
  for (const entry of checkedCurrent.diagnostics) {
    if (entry.code === 'structure-unspellable') losses.add(`${entry.path}/value`)
  }
  const additional = retained.filter(repair => !losses.has(repair.path)).map(repair => repair.entry)
  const diagnostics = inDocumentOrder(document, [...checkedCurrent.diagnostics, ...additional])
  return { output: { ...checkedCurrent, diagnostics }, stats: combineStats(passes) }
}
