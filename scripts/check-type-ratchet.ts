// Keeps the production TypeScript weak-type and assertion counts from growing.
// Lower a baseline only after the corresponding source count has fallen.
//
// TYPE_RATCHET_BASE=<commit> (pull requests): a count above the baseline fails only when it is also above the
// count of that commit, so a pull request does not fail for growth that others merged.
// TYPE_RATCHET_WARN=1 (scheduled runs of main): report a count above the baseline without failing.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

interface Counts {
  unknown: number
  assertions: number
  nonNull: number
}

const SCRIPT = fileURLToPath(import.meta.url)
const ROOT = join(dirname(SCRIPT), '..')
const DIRECTORIES = ['src', 'public', 'cli', 'import/src', 'lint', 'migrate', 'upgrade/src', 'extensions']
const BASELINE: Counts = { unknown: 899, assertions: 793, nonNull: 2231 }
const KEYS: (keyof Counts)[] = ['unknown', 'assertions', 'nonNull']

function sourceFiles(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(path))
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) files.push(path)
  }
  return files
}

function countSource(path: string, counts: Counts): void {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  function visit(node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.UnknownKeyword) counts.unknown++
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) counts.assertions++
    if (ts.isNonNullExpression(node)) counts.nonNull++
    ts.forEachChild(node, visit)
  }
  visit(source)
}

export function typeCounts(root = ROOT): Counts {
  const counts: Counts = { unknown: 0, assertions: 0, nonNull: 0 }
  for (const directory of DIRECTORIES) {
    const path = join(root, directory)
    if (root !== ROOT && !existsSync(path)) continue
    for (const file of sourceFiles(path)) countSource(file, counts)
  }
  return counts
}

function countsOfCommit(commit: string): Counts {
  const directory = mkdtempSync(join(tmpdir(), 'type-ratchet-'))
  try {
    const listed = execFileSync('git', ['ls-tree', '--name-only', commit, '--', ...DIRECTORIES], { cwd: ROOT, encoding: 'utf8' })
    const archive = join(directory, 'base.tar')
    execFileSync('git', ['archive', '-o', archive, commit, '--', ...listed.split('\n').filter(Boolean)], { cwd: ROOT })
    execFileSync('tar', ['-xf', archive, '-C', directory])
    return typeCounts(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** The keys that fail: above the baseline, and above the base when there is one. */
export function exceeded(counts: Counts, baseline: Counts, base?: Counts): (keyof Counts)[] {
  return KEYS.filter((key) => counts[key] > baseline[key] && (base === undefined || counts[key] > base[key]))
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === SCRIPT) {
  const counts = typeCounts()
  console.log(`Type ratchet: ${JSON.stringify(counts)}`)
  if (!process.argv.includes('--print')) {
    const over = exceeded(counts, BASELINE)
    const commit = process.env.TYPE_RATCHET_BASE
    const base = over.length > 0 && commit ? countsOfCommit(commit) : undefined
    const failed = process.env.TYPE_RATCHET_WARN === '1' ? [] : exceeded(counts, BASELINE, base)
    for (const key of over) {
      const text = `${key}: ${counts[key]} exceeds baseline ${BASELINE[key]}` + (base ? `, the base has ${base[key]}` : '')
      console.log(`::${failed.includes(key) ? 'error' : 'warning'}::${text}`)
    }
    if (failed.length > 0) process.exitCode = 1
  }
}
