// C2-W-016 and C2-W-117: a supplied code value can lose a later line to a block opener.
// Retry only a reported value, and keep each line feed that the reader can still spell.
import { nodeAtPointer } from './annotation-text.ts'
import { cloneTree, type DocumentNode } from './ast.ts'
import { buildSource } from './ast-blocks.ts'
import type { Diagnostic } from './diagnostics.ts'
import { codeSpan } from './write-inline.ts'
import type { WriteOutput } from './write.ts'

type Written<T> = { output: WriteOutput, stats: T }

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

function tryValue<T>(tree: DocumentNode, path: string, value: string,
  write: (tree: DocumentNode) => Written<T>): Written<T> | null {
  codeAt(tree, path)!.value = value
  const trial = write(tree)
  return losesValue(trial.output, path) || trial.output.diagnostics.some(d => d.code === 'writer-refused') ? null : trial
}

/** Use the fewest substitutions that keep the code node in the written tree. */
export function repairCodeLineFeeds<T>(document: DocumentNode, first: Written<T>, enabled: boolean, check: boolean,
  write: (tree: DocumentNode) => Written<T>): Written<T> {
  if (!enabled || !check) return first
  let tree = document
  let current = first
  const retained: Diagnostic[] = []
  for (const entry of first.output.diagnostics) {
    const path = valuePath(entry)
    const original = path === null ? null : codeAt(tree, path)?.value
    if (path === null || original === undefined || original === null || !original.includes('\n')) continue
    const candidate = cloneTree(tree)
    const nearest = nearestValue(original)
    const trial = tryValue(candidate, path, nearest, write) ??
      (nearest === original.replaceAll('\n', ' ') ? null : tryValue(candidate, path, original.replaceAll('\n', ' '), write))
    if (trial === null) continue
    tree = candidate
    current = trial
    retained.push(entry)
  }
  if (retained.length === 0) return first
  const diagnostics = [...current.output.diagnostics, ...retained]
  diagnostics.sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '', undefined, { numeric: true }))
  return { ...current, output: { ...current.output, diagnostics } }
}
