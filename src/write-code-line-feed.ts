// C2-W-016 and C2-W-117: a supplied code value can lose a later line to a block opener.
// Retry only a reported value, and keep each line feed that the reader can still spell.
import { nodeAtPointer } from './annotation-text.ts'
import { cloneTree, type DocumentNode } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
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

function restoreSpellableBreaks<T>(document: DocumentNode, path: string, original: string,
  write: (tree: DocumentNode) => Written<T>): Written<T> {
  const code = codeAt(document, path)!
  let written = write(document)
  for (let at = 0; at < original.length; at++) {
    if (original[at] !== '\n') continue
    code.value = code.value.slice(0, at) + '\n' + code.value.slice(at + 1)
    const trial = write(document)
    if (losesValue(trial.output, path)) code.value = code.value.slice(0, at) + ' ' + code.value.slice(at + 1)
    else written = trial
  }
  return written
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
    codeAt(candidate, path)!.value = original.replaceAll('\n', ' ')
    const trial = write(candidate)
    if (losesValue(trial.output, path) || trial.output.diagnostics.some(d => d.code === 'writer-refused')) continue
    tree = candidate
    current = restoreSpellableBreaks(tree, path, original, write)
    retained.push(entry)
  }
  if (retained.length === 0) return first
  const diagnostics = [...current.output.diagnostics, ...retained]
  diagnostics.sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '', undefined, { numeric: true }))
  return { ...current, output: { ...current.output, diagnostics } }
}
