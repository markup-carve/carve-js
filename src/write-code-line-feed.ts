// C2-W-016 and C2-W-117: a supplied code value can lose a later line to a block opener.
// Retry only a reported value, and keep each line feed that the reader can still spell.
import { nodeAtPointer } from './annotation-text.ts'
import { cloneTree, type DocumentNode } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import { buildSource } from './ast-blocks.ts'
import { inDocumentOrder, type Diagnostic } from './diagnostics.ts'
import { codeSpan } from './write-code-span.ts'
import type { WriteOutput, WriterStats } from './write.ts'

type Written = { output: WriteOutput, stats: WriterStats }
interface CodeRepair { path: string, value: string, entry: Diagnostic }
type ProbeContainer = 'list' | 'quote' | 'plain'
const LOSSES = new Set(['structure-unspellable', 'field-unspellable', 'writer-refused'])
const ORDERED_INTERRUPT = /^[ \t]*(?:1[.)][ \t]+|[ai][.)][ \t]+|[AI][)][ \t]+|[AI]\.[ \t]{2,})/u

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
    this.run = /^`+/u.exec(this.sourceLines[0] ?? '')?.[0] ?? '`'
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
      const sourceLine = `${joined}${at + 2 === this.valueLines.length - 1 && joined.endsWith('`') ? ' ' : ''}`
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
      const sourceLine = `${nextLine}${following === this.separators.length && nextLine.endsWith('`') ? ' ' : ''}`
      if (spellsLine(nextLine, sourceLine, this.run, this.container, following < this.separators.length)) {
        this.separators[at] = '\n'
      }
    }
  }

  private keepSpace(at: number): boolean {
    const next = this.valueLines[at + 1] ?? ''
    return this.separators[at] !== ' ' || /[ \t\r]$/u.test(this.valueLines[at] ?? '') ||
      (this.container === 'list' && ORDERED_INTERRUPT.test(next)) ||
      /^[ \t]*(?:%%|:::|#{1,6}[ \t]|[-*+][ \t])/u.test(next) || /^[ \t]{4}/u.test(next)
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

/** A value that reads back unchanged did not incur a field loss. What changed beside it did, if no other loss names it. */
function dropSpelledCodeLosses(document: DocumentNode, output: WriteOutput): WriteOutput {
  const repairs = repairsOf(document, output.diagnostics)
  if (repairs.length === 0) return output
  const readback = buildSource(output.source, false).document
  const spelled = new Set(repairs.filter(repair => codeAt(readback, repair.path)?.value === repair.value)
    .map(repair => repair.path))
  if (spelled.size === 0) return output
  const kept = output.diagnostics.filter(entry => !spelled.has(entry.path ?? ''))
  if (kept.some(({ code }) => LOSSES.has(code))) return { ...output, diagnostics: kept }
  const moved = new Map<string, Diagnostic>()
  for (const { path, entry } of repairs) {
    if (!spelled.has(path)) continue
    const lost = lostBeside(document, readback, path)
    if (lost !== null) moved.set(lost, { ...entry, code: 'structure-unspellable', path: lost,
      message: `Carve source cannot spell a ${nodeAtPointer(document, lost)?.type ?? 'code'} node here` })
  }
  return { ...output, diagnostics: inDocumentOrder(document, [...kept, ...moved.values()]) }
}

/** The first node that reads back differently in the block of the code at `path`, or null. */
function lostBeside(document: DocumentNode, readback: DocumentNode, path: string): string | null {
  const top = /^\/children\/\d+/u.exec(path)?.[0] ?? ''
  const block = nodeAtPointer(document, top)
  const read = nodeAtPointer(readback, top)
  if (block !== null && read !== null && treesEqual(block, read)) return null
  const list = path.slice(0, path.lastIndexOf('/', path.length - '/value'.length - 1))
  for (let at = 0; ; at++) {
    const node = nodeAtPointer(document, `${list}/${at}`)
    if (node === null) return list.slice(0, list.lastIndexOf('/'))
    const other = nodeAtPointer(readback, `${list}/${at}`)
    if (other === null || !treesEqual(node, other)) return `${list}/${at}`
  }
}

function setValue(document: DocumentNode, repair: CodeRepair, value: string): void {
  const node = codeAt(document, repair.path)
  if (node === null) throw new Error(`Missing code node at ${repair.path}`)
  node.value = value
}

function hasRefusal(output: WriteOutput): boolean {
  return output.diagnostics.some(entry => entry.code === 'writer-refused')
}

function unresolvedRepairs(document: DocumentNode, output: WriteOutput, repairs: readonly CodeRepair[]): CodeRepair[] {
  const losses = valueLossPaths(output)
  const flagged = repairs.filter(repair => losses.has(repair.path))
  if (flagged.length === 0) return []
  const readback = buildSource(output.source, false).document
  return flagged.filter(repair => codeAt(readback, repair.path)?.value !== codeAt(document, repair.path)?.value)
}

function finalBreakValue(value: string): string {
  const last = value.lastIndexOf('\n')
  return last < 0 ? value : `${value.slice(0, last).replace(/\n/gu, ' ')}${value.slice(last)}`
}

function firstBreakValue(value: string): string {
  const first = value.indexOf('\n')
  return first < 0 ? value : `${value.slice(0, first + 1)}${value.slice(first + 1).replace(/\n/gu, ' ')}`
}

class CodeRepairFallback {
  private readonly candidate: DocumentNode
  private current: Written
  private readonly write: (tree: DocumentNode) => Written

  constructor(candidate: DocumentNode, current: Written, write: (tree: DocumentNode) => Written) {
    this.candidate = candidate
    this.current = current
    this.write = write
  }

  run(repairs: readonly CodeRepair[]): { current: Written, unresolved: CodeRepair[] } | null {
    if (hasRefusal(this.current.output)) return null
    let unresolved = this.unresolved(repairs)
    if (unresolved.length > 0) {
      this.apply(unresolved, firstBreakValue)
      if (!hasRefusal(this.current.output)) unresolved = this.unresolved(unresolved)
    }
    if (unresolved.length > 0) {
      this.apply(unresolved, finalBreakValue)
      if (!hasRefusal(this.current.output)) unresolved = this.unresolved(unresolved)
    }
    if (unresolved.length > 0) {
      this.apply(unresolved, value => value.replace(/\n/gu, ' '))
      if (!hasRefusal(this.current.output)) unresolved = this.unresolved(unresolved)
    }
    if (hasRefusal(this.current.output)) return null
    if (unresolved.length > 0) this.apply(unresolved, value => value)
    return { current: this.current, unresolved }
  }

  private unresolved(repairs: readonly CodeRepair[]): CodeRepair[] {
    return unresolvedRepairs(this.candidate, this.current.output, repairs)
  }

  private apply(repairs: readonly CodeRepair[], valueOf: (value: string) => string): void {
    for (const repair of repairs) setValue(this.candidate, repair, valueOf(repair.value))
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
    stats.differences.push(...pass.differences)
    stats.work.push(...pass.work)
    for (const [reason, count] of pass.reasons) stats.reasons.set(reason, (stats.reasons.get(reason) ?? 0) + count)
    for (const [reason, sample] of pass.samples) if (!stats.samples.has(reason)) stats.samples.set(reason, sample)
  }
  const droppedLosses = passes[passes.length - 1]?.droppedLosses
  if (droppedLosses !== undefined) stats.droppedLosses = droppedLosses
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
  for (const repair of repairs) {
    setValue(candidate, repair, new CodeValueRepair(repair.value, containerOf(document, repair.path)).nearest())
  }
  const passes = [first.stats]
  const trackedWrite = (tree: DocumentNode): Written => {
    const written = write(tree)
    passes.push(written.stats)
    return written
  }
  const outcome = new CodeRepairFallback(candidate, trackedWrite(candidate), trackedWrite).run(repairs)
  if (outcome === null) return checkedFirst
  const { current, unresolved } = outcome
  const unresolvedPaths = new Set(unresolved.map(repair => repair.path))
  const retained = repairs.filter(repair => codeAt(candidate, repair.path)?.value !== repair.value &&
    !unresolvedPaths.has(repair.path))
  if (retained.length === 0) return checkedFirst
  const checkedCurrent = dropSpelledCodeLosses(document, current.output)
  const losses = valueLossPaths(checkedCurrent)
  const additional = retained.filter(repair => !losses.has(repair.path)).map(repair => repair.entry)
  const diagnostics = inDocumentOrder(document, [...checkedCurrent.diagnostics, ...additional])
  return { output: { ...checkedCurrent, diagnostics }, stats: combineStats(passes) }
}
