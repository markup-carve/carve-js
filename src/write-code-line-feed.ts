// C2-W-016 and C2-W-117: a supplied code value can lose a later line to a block opener.
// Retry only a reported value, and keep each line feed that the reader can still spell.
import { nodeAtPointer } from './annotation-text.ts'
import { cloneTree, type DocumentNode } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import { inDocumentOrder, type Diagnostic } from './diagnostics.ts'
import { codeSpan } from './write-inline.ts'
import type { WriteOutput } from './write.ts'

type Written<T> = { output: WriteOutput, stats: T }
interface CodeRepair { path: string, value: string, entry: Diagnostic }

function valuePath(entry: Diagnostic): string | null {
  return entry.code === 'field-unspellable' && entry.path?.endsWith('/value') === true
    ? entry.path : null
}

function losesValue(output: WriteOutput, path: string): boolean {
  return output.diagnostics.some(entry => entry.code === 'field-unspellable' && entry.path === path)
}

function codeAt(document: DocumentNode, path: string) {
  const node = nodeAtPointer(document, path.slice(0, -'/value'.length))
  return node?.type === 'code' ? node : null
}

/** The reader must keep the same code value when this one continuation is written inside an item. */
function spellsLine(valueLine: string, sourceLine: string, run: string): boolean {
  const parsed = buildSource(`- x ${run}a\n  ${sourceLine}${run}\n`, false).document.children[0]
  if (parsed?.type !== 'list') return false
  const paragraph = parsed.children[0]?.children[0]
  if (paragraph?.type !== 'paragraph') return false
  const code = paragraph.children.find(node => node.type === 'code')
  return code?.type === 'code' && code.value === `a\n${valueLine}`
}

/** Probe each later line once; keep line feeds that do not open a block. */
function nearestValue(value: string): string {
  const valueLines = value.split('\n')
  const sourceLines = codeSpan(value).split('\n')
  const run = /^`+/u.exec(sourceLines[0]!)![0]
  const separators = Array<string>(valueLines.length - 1).fill('\n')
  let orderedBefore = false
  for (let at = 1; at < valueLines.length; at++) {
    const line = valueLines[at]!
    const before = valueLines[at - 1]!
    const ordered = /^[ \t]*(?:[0-9]+|[a-zA-Z]+)[.)][ \t]+/u.test(line)
    const sourceLine = sourceLines[at]!
    const content = sourceLine.endsWith(run) ? sourceLine.slice(0, -run.length) : sourceLine
    const spells = spellsLine(line, content, run)
    const losesLineEnd = /[ \t\r]$/u.test(before) || (at > 1 && /^[ \t]*$/u.test(before))
    if (!spells || losesLineEnd || (orderedBefore && ordered)) separators[at - 1] = ' '
    orderedBefore = ordered && separators[at - 1] === ' '
  }
  for (let at = valueLines.length - 2; at >= 0; at--) {
    if (separators[at] !== ' ') continue
    if (/[ \t\r]$/u.test(valueLines[at]!)) continue
    if (/^[ \t]*(?:[0-9]+|[a-zA-Z]+)[.)][ \t]+/u.test(valueLines[at + 1]!)) continue
    let nextLine = valueLines[at + 1]!
    for (let following = at + 1; following < separators.length && separators[following] === ' '; following++) {
      nextLine += ' ' + valueLines[following + 1]!
    }
    if (spellsLine(nextLine, nextLine, run)) separators[at] = '\n'
  }
  return valueLines.map((line, at) => line + (separators[at] ?? '')).join('')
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

function setValue(document: DocumentNode, repair: CodeRepair, value: string): void {
  codeAt(document, repair.path)!.value = value
}

function hasRefusal(output: WriteOutput): boolean {
  return output.diagnostics.some(entry => entry.code === 'writer-refused')
}

/** Use the fewest substitutions that keep the code node in the written tree. */
export function repairCodeLineFeeds<T>(document: DocumentNode, first: Written<T>, enabled: boolean, check: boolean,
  write: (tree: DocumentNode) => Written<T>): Written<T> {
  if (!enabled || !check) return first
  const repairs = repairsOf(document, first.output.diagnostics)
  if (repairs.length === 0) return first
  const candidate = cloneTree(document)
  for (const repair of repairs) setValue(candidate, repair, nearestValue(repair.value))
  let current = write(candidate)
  if (hasRefusal(current.output)) return first
  const unresolved = repairs.filter(repair => losesValue(current.output, repair.path))
  if (unresolved.length > 0) {
    for (const repair of unresolved) setValue(candidate, repair, repair.value)
    current = write(candidate)
  }
  const retained = repairs.filter(repair => codeAt(candidate, repair.path)?.value !== repair.value &&
    !losesValue(current.output, repair.path)).map(repair => repair.entry)
  if (retained.length === 0) return first
  const diagnostics = inDocumentOrder(document, [...current.output.diagnostics, ...retained])
  return { ...current, output: { ...current.output, diagnostics } }
}
