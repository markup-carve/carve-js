// C2-W-016 and C2-W-117: a supplied code value can lose a later line to a block opener.
// Retry only a reported value, and keep each line feed that the reader can still spell.
import { nodeAtPointer } from './annotation-text.ts'
import { cloneTree, type DocumentNode } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import type { Diagnostic } from './diagnostics.ts'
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

/** A continuation that interrupts a list item also opens a block at a code span's content column. */
function opensBlock(line: string): boolean {
  const parsed = buildSource(`- x\n  ${line}\n`, false).document.children[0]
  return parsed?.type === 'list' && parsed.children[0]?.children.length !== 1
}

/** Probe each later line once; keep line feeds that do not open a block. */
function nearestValue(value: string): string {
  const valueLines = value.split('\n')
  const sourceLines = codeSpan(value).split('\n')
  const separators = Array<string>(valueLines.length - 1).fill('\n')
  let changed = false
  for (let at = 1; at < valueLines.length; at++) {
    if (!opensBlock(sourceLines[at]!)) continue
    separators[at - 1] = ' '
    changed = true
  }
  return changed ? valueLines.map((line, at) => line + (separators[at] ?? '')).join('') : value.replaceAll('\n', ' ')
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
  const failed = repairs.filter(repair => losesValue(current.output, repair.path))
  if (hasRefusal(current.output) || failed.length > 0) {
    for (const repair of hasRefusal(current.output) ? repairs : failed) {
      setValue(candidate, repair, repair.value.replaceAll('\n', ' '))
    }
    current = write(candidate)
  }
  const unresolved = repairs.filter(repair => losesValue(current.output, repair.path))
  if (hasRefusal(current.output)) return first
  if (unresolved.length > 0) {
    for (const repair of unresolved) setValue(candidate, repair, repair.value)
    current = write(candidate)
  }
  const retained = repairs.filter(repair => codeAt(candidate, repair.path)?.value !== repair.value &&
    !losesValue(current.output, repair.path)).map(repair => repair.entry)
  if (retained.length === 0) return first
  const diagnostics = [...current.output.diagnostics, ...retained]
  diagnostics.sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '', undefined, { numeric: true }))
  return { ...current, output: { ...current.output, diagnostics } }
}
