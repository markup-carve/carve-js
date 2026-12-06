import { required } from '../src/required.ts'
import { readFileSync } from 'node:fs'
import { parse, write } from '../src/index.ts'
import { diffTree, type PatchOperation } from '../src/tree-patch.ts'
import { mergeTree } from '../src/tree-merge.ts'
import { CliError } from './errors.ts'
import { type ParsedArgs, UsageError } from './flags.ts'

function readTree(path: string): ReturnType<typeof parse> {
  let bytes: Uint8Array
  try { bytes = path === '-' ? readFileSync(0) : readFileSync(path) }
  catch (error) { throw new CliError('input-unreadable', `${path}: ${String(error)}`) }
  return parse(bytes, { positions: false })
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

/** C2-T-065: buffer both the result and its source before writing either stream. */
export function mergeFiles(args: ParsedArgs): number {
  if (args.files.length !== 3 || args.files.includes('-')) throw new UsageError('merge takes three file paths')
  const [base, ours, theirs] = args.files.map(readTree)
  const result = mergeTree(required(base), required(ours), required(theirs))
  if (result.status === 'conflicted') {
    if (args.values['json'] === true) process.stdout.write(`${JSON.stringify(result)}\n`)
    process.stderr.write('carve[merge-conflict]: tree changes conflict\n')
    return 1
  }
  const output = args.values['json'] === true ? `${JSON.stringify(result)}\n` : write(result.tree)
  process.stdout.write(output)
  return 0
}
