import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parse, treesEqual, write } from '../src/index.ts'
import { gitDocument, mergeTree } from '../src/tree-merge.ts'
import { diffTree, type PatchOperation } from '../src/tree-patch.ts'

const usage = `Usage: carve git diff PATH OLD_FILE OLD_HEX OLD_MODE NEW_FILE NEW_HEX NEW_MODE
       carve git merge [--markers] BASE OURS THEIRS [PATH]
`

function document(bytes: Uint8Array | string) {
  return gitDocument(parse(bytes, { positions: false }))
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

function diff(path: string, before: string, after: string): number {
  const patch = diffTree(side(before), side(after))
  if (patch.length) process.stdout.write(`diff --carve ${quoted(path)}\n${patch.map(change).join('')}`)
  return 0
}

function replace(path: string, source: string): void {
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
  const current = document(ours)
  const result = mergeTree(document(base), current, document(theirs))
  if (result.status === 'conflicted') {
    for (const conflict of result.conflicts) {
      process.stderr.write(`${quoted(path)}: ${conflict.reason} at ${quoted(conflict.path)}\n`)
    }
    if (markers) replace(oursPath, `<<<<<<< ours\n${block(ours)}=======\n${block(theirs)}>>>>>>> theirs\n`)
    return 1
  }
  if (!treesEqual(current, result.tree)) {
    const source = write(result.tree)
    if (!treesEqual(document(source), result.tree)) throw new Error('merged source changed meaning on readback')
    replace(oursPath, source)
  }
  return 0
}

export function gitDriver(args: string[]): number {
  try {
    if (args.length === 1 && args[0] === '--help') {
      process.stdout.write(usage)
      return 0
    }
    const [command, ...files] = args
    if (command === 'diff' && files.length === 7) {
      const [path, before, , , after] = files as [string, string, string, string, string, string, string]
      return diff(path, before, after)
    }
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
