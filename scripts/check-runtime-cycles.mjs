// Guard the runtime module graph while phase-boundary cycles are removed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve, relative } from 'node:path'
import ts from 'typescript'

const files = execFileSync('git', ['ls-files', 'src', 'public', 'import/src'], { encoding: 'utf8' })
  .trim().split('\n').filter(file => file.endsWith('.ts')).map(file => resolve(file))
const known = new Set(files)
const edges = new Map()

function runtimeSpecifier(node) {
  if (ts.isImportDeclaration(node)) {
    if (node.importClause?.isTypeOnly) return null
    const named = node.importClause?.namedBindings
    if (!node.importClause?.name && named && ts.isNamedImports(named) && named.elements.every(entry => entry.isTypeOnly)) return null
  } else if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return null
    if (node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.every(entry => entry.isTypeOnly)) return null
  } else return null
  return node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null
}

for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const imports = []
  for (const statement of source.statements) {
    const spec = runtimeSpecifier(statement)
    if (spec?.startsWith('.') !== true) continue
    const target = resolve(dirname(file), spec.replace(/\.js$/u, '.ts'))
    if (known.has(target)) imports.push(target)
  }
  edges.set(file, imports)
}

function components() {
  let next = 0
  const ids = new Map(), lows = new Map(), stack = [], active = new Set(), cycles = []
  function visit(file) {
    ids.set(file, next); lows.set(file, next++)
    stack.push(file); active.add(file)
    for (const target of edges.get(file) ?? []) {
      if (!ids.has(target)) { visit(target); lows.set(file, Math.min(lows.get(file), lows.get(target))) }
      else if (active.has(target)) lows.set(file, Math.min(lows.get(file), ids.get(target)))
    }
    if (lows.get(file) !== ids.get(file)) return
    const group = []
    let target
    do { target = stack.pop(); active.delete(target); group.push(relative('.', target)) } while (target !== file)
    if (group.length > 1) cycles.push(group.sort())
  }
  for (const file of files) if (!ids.has(file)) visit(file)
  return cycles.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]))
}

const cycles = components()
if (process.argv.includes('--show')) {
  process.stdout.write(`${JSON.stringify(cycles, null, 2)}\n`)
} else {
  const baseline = JSON.parse(readFileSync(new URL('./runtime-cycle-baseline.json', import.meta.url), 'utf8'))
  const grown = cycles.filter(group => !baseline.some(old => group.every(file => old.includes(file))))
  if (grown.length > 0) {
    process.stderr.write(`New runtime import cycle: ${JSON.stringify(grown)}\n`)
    process.exitCode = 1
  } else process.stdout.write(`${cycles.length} contained runtime components; no new cycle\n`)
}
