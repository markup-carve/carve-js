import { isUtf8 } from 'node:buffer'
import { CARVE_VERSION } from './version.ts'
import { required } from '../src/required.ts'
import { createRequire } from 'node:module'
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parse, treesEqual, write } from '../src/index.ts'
import { gitDocument, mergeGitDocuments } from '../src/tree-merge.ts'
import { diffTree, type PatchOperation } from '../src/tree-patch.ts'

const usage = `Usage: carve git diff PATH OLD_FILE OLD_HEX OLD_MODE NEW_FILE NEW_HEX NEW_MODE
       carve git merge [--markers] BASE OURS THEIRS [PATH]
`

function parsed(bytes: Uint8Array | string) {
  if (typeof bytes !== 'string' && !isUtf8(bytes)) throw new Error('invalid UTF-8 input')
  return parse(bytes, { positions: false })
}

function document(bytes: Uint8Array | string) {
  return gitDocument(parsed(bytes))
}

function printable(text: string): string {
  return text.replace(/[\x7f-\x9f\u2028\u2029]/gu,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

function quoted(text: string): string {
  return printable(JSON.stringify(text))
}

function change(operation: PatchOperation): string {
  const pointer = quoted(operation.path)
  const detail = 'value' in operation ? JSON.stringify(operation.value)
    : 'from' in operation ? `from ${quoted(operation.from)}` : ''
  const safe = printable(detail)
  const preview = safe.length > 160 ? `${safe.slice(0, 159)}…` : safe
  return `${operation.op} ${pointer}${preview ? ' ' + preview : ''}\n`
}

function side(file: string) {
  return document(file === '/dev/null' ? '' : readFileSync(file))
}

function diff(files: string[]): number {
  const name = quoted(required(files[0]))
  if (files.length === 1) {
    process.stdout.write(`Unmerged path ${name}\n`)
    return 0
  }
  const header = files.length === 9 ? `${name} -> ${quoted(required(files[7]))}` : name
  const patch = diffTree(side(required(files[1])), side(required(files[4])))
  if (patch.length) process.stdout.write(`diff --carve ${header}\n${patch.map(change).join('')}`)
  return 0
}

function replace(path: string, source: string): void {
  // Only a merge that writes a file needs crypto. Keep it out of ordinary CLI renders.
  const load: (id: 'node:crypto') => typeof import('node:crypto') = createRequire(import.meta.url)
  const { randomUUID } = load('node:crypto')
  const temp = join(dirname(path), `.carve-${randomUUID()}`)
  writeFileSync(temp, source, { flag: 'wx', mode: statSync(path).mode })
  renameSync(temp, path)
}

function block(bytes: Buffer): string {
  const text = bytes.toString()
  return text === '' || text.endsWith('\n') ? text : text + '\n'
}

function merge(basePath: string, oursPath: string, theirsPath: string, path: string, markers: boolean): number {
  const base = readFileSync(basePath)
  const ours = readFileSync(oursPath)
  const theirs = readFileSync(theirsPath)
  const current = parsed(ours)
  const result = mergeGitDocuments(parsed(base), current, parsed(theirs))
  if (result.status === 'conflicted') {
    for (const conflict of result.conflicts) {
      process.stderr.write(`${quoted(path)}: ${conflict.reason} at ${quoted(conflict.path)}\n`)
    }
    if (markers) replace(oursPath, `<<<<<<< ours\n${block(ours)}=======\n${block(theirs)}>>>>>>> theirs\n`)
    return 1
  }
  const expected = gitDocument(result.tree)
  if (!treesEqual(gitDocument(current), expected)) {
    const source = write(result.tree)
    if (!treesEqual(document(source), expected)) throw new Error('merged source changed meaning on readback')
    replace(oursPath, source)
  }
  return 0
}

function asksHelp(args: readonly string[]): boolean {
  // Git runs the diff driver with the path alone for an unmerged file, and that file can be named `--help`.
  if (args[0] === 'diff' && process.env['GIT_DIFF_PATH_COUNTER'] !== undefined) return false
  const [flag, ...rest] = args[0] === 'diff' || args[0] === 'merge' ? args.slice(1) : args
  return rest.length === 0 && (flag === '--help' || flag === '-h')
}

export function gitDriver(args: string[]): number {
  try {
    if (args.length === 1 && (args[0] === '--version' || args[0] === '-V')) {
      process.stdout.write(`carve-js ${CARVE_VERSION}\n`)
      return 0
    }
    if (asksHelp(args)) {
      process.stdout.write(usage)
      return 0
    }
    const [command, ...files] = args
    if (command === 'diff' && [1, 7, 9].includes(files.length)) return diff(files)
    const markers = files[0] === '--markers'
    if (markers) files.shift()
    if (command === 'merge' && (files.length === 3 || files.length === 4)) {
      const [base, ours, theirs, path = ours] = files as [string, string, string, string?]
      return merge(base, ours, theirs, path, markers)
    }
    process.stderr.write(usage)
  } catch (error) {
    process.stderr.write(`carve git: ${quoted(String(error))}\n`)
  }
  return 2
}
