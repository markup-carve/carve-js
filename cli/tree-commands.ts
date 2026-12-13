import { required } from '../src/required.ts'
import { readFileSync } from 'node:fs'
import { CarveWriteError, parse, parseWithLayout, write } from '../src/index.ts'
import { writerHasLoss } from '../src/write.ts'
import { diffTree, type PatchOperation } from '../src/tree-patch.ts'
import { mergeTree } from '../src/tree-merge.ts'
import { applySourcePatch, createSourcePatch, type SourceSnapshot } from '../src/source-patch.ts'
import type { DocumentNode } from '../src/ast.ts'
import { CliError } from './errors.ts'
import { type ParsedArgs, UsageError } from './flags.ts'

function readBytes(path: string): Uint8Array {
  try { return path === '-' ? readFileSync(0) : readFileSync(path) }
  catch (error) { throw new CliError('input-unreadable', `${path}: ${String(error)}`) }
}

function readTree(path: string): ReturnType<typeof parse> {
  return parse(readBytes(path), { positions: false })
}

/** C2-T-065 `--keep-layout`: OURS parsed once with its layout, under the merge's parse context. */
type OursSnapshot = SourceSnapshot & { readonly source: Uint8Array }
interface Written { readonly output: string | Uint8Array, readonly warning: string }

function readSnapshot(path: string): OursSnapshot {
  const source = readBytes(path)
  const { tree, layout } = parseWithLayout(source)
  return { source, tree, layout }
}

function operationLine(operation: PatchOperation): string {
  const value = 'value' in operation ? ` ${JSON.stringify(operation.value)}` : 'from' in operation ? ` from ${operation.from}` : ''
  return `${operation.op} ${operation.path === '' ? '/' : operation.path}${value}\n`
}

/** The reference engine's JSON Patch command, with status 1 when trees differ. */
export function diffFiles(args: ParsedArgs): number {
  if (args.files.length !== 2) throw new UsageError('diff takes two files')
  const [before, after] = args.files.map(readTree)
  const patch = diffTree(required(before), required(after))
  process.stdout.write(args.values['json'] === true ? `${JSON.stringify(patch, null, 2)}\n` : patch.map(operationLine).join(''))
  return patch.length === 0 ? 0 : 1
}

/**
 * C2-W-134: the merged tree has no positions, so the entries of a refusal are written as C2-T-019 lines without a range,
 * named after OURS, the file the merge result replaces.
 */
function mergeRefusal(ours: string, error: CarveWriteError): string {
  const losses = error.diagnostics.filter((entry) => writerHasLoss([entry])).map((entry) => `${entry.code} at ${entry.path || '/'}`)
  const others = error.diagnostics.filter((entry) => !writerHasLoss([entry]))
  return [`carve[writer-refused]: ${ours}: ${losses.join(', ')}\n`,
    ...others.map((entry) => `${ours}: ${entry.severity} ${entry.code} ${entry.message}\n`)].join('')
}

/**
 * C2-T-065 `--keep-layout`: OURS with the source patch to the merged tree applied, or the canonical output with one
 * stderr line when the planner returns Unresolved (C2-T-067 forbids a silent whole-file rewrite).
 */
function keptLayout(snapshot: OursSnapshot, tree: DocumentNode): Written {
  const result = createSourcePatch(snapshot, tree)
  if (result.status === 'ready') return { output: applySourcePatch(snapshot.source, result.patch), warning: '' }
  const reason = result.diagnostics[0]
  const detail = reason === undefined ? '' : `: ${reason.code} ${reason.message}`
  return { output: write(tree), warning: `carve: merge --keep-layout wrote canonical output, no source patch${detail}\n` }
}

function mergedSource(tree: DocumentNode, snapshot: OursSnapshot | undefined): Written {
  return snapshot === undefined ? { output: write(tree), warning: '' } : keptLayout(snapshot, tree)
}

/** C2-T-065: buffer both the result and its source before writing either stream. */
export function mergeFiles(args: ParsedArgs): number {
  if (args.files.length !== 3 || args.files.includes('-')) throw new UsageError('merge takes three file paths')
  const json = args.values['json'] === true
  const keepLayout = args.values['keep-layout'] === true
  if (json && keepLayout) throw new UsageError('--keep-layout cannot be combined with --json')
  const [basePath, oursPath, theirsPath] = args.files as [string, string, string]
  const base = readTree(basePath)
  const snapshot = keepLayout ? readSnapshot(oursPath) : undefined
  const ours = snapshot === undefined ? readTree(oursPath) : parse(snapshot.source, { positions: false })
  const result = mergeTree(base, ours, readTree(theirsPath))
  if (result.status === 'conflicted') {
    if (json) process.stdout.write(`${JSON.stringify(result)}\n`)
    process.stderr.write('carve[merge-conflict]: tree changes conflict\n')
    return 1
  }
  let written: Written
  try { written = json ? { output: `${JSON.stringify(result)}\n`, warning: '' } : mergedSource(result.tree, snapshot) }
  catch (error) {
    if (!(error instanceof CarveWriteError)) throw error
    process.stderr.write(mergeRefusal(oursPath, error))
    return 1
  }
  process.stdout.write(written.output)
  if (written.warning !== '') process.stderr.write(written.warning)
  return 0
}
