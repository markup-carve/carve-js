// Keeps the production TypeScript weak-type and assertion counts from growing.
// Lower a baseline only after the corresponding source count has fallen.
import { readdirSync, readFileSync } from 'node:fs'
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
const BASELINE: Counts = { unknown: 899, assertions: 791, nonNull: 2231 }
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

export function typeCounts(): Counts {
  const counts: Counts = { unknown: 0, assertions: 0, nonNull: 0 }
  for (const directory of DIRECTORIES) {
    for (const path of sourceFiles(join(ROOT, directory))) countSource(path, counts)
  }
  return counts
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === SCRIPT) {
  const counts = typeCounts()
  console.log(`Type ratchet: ${JSON.stringify(counts)}`)
  if (!process.argv.includes('--print')) {
    for (const key of KEYS) {
      if (counts[key] > BASELINE[key]) throw new Error(`${key}: ${counts[key]} exceeds baseline ${BASELINE[key]}`)
    }
  }
}
