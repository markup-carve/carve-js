// Declaration emit for the 0.2 entries with the installed compiler and TypeScript 5.9.
//   node scripts/check-public-types.ts
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const root = join(import.meta.dirname, '..')
const packageExports = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  exports: Record<string, string | { import: { types?: string } }>
}).exports
const publicSources = Object.entries(packageExports).flatMap(([subpath, entry]) => {
  if (subpath === './package.json') return []
  if (typeof entry === 'string' || entry.import.types === undefined) throw new Error(`missing public declaration: ${subpath}`)
  const match = /^\.\/dist\/types\/(.+)\.d\.ts$/u.exec(entry.import.types)
  if (match === null) throw new Error(`unmapped public declaration: ${entry.import.types}`)
  return [`${match[1]}.ts`]
})

function compiler(name: string): string {
  return join(dirname(require.resolve(`${name}/package.json`)), 'lib/tsc.js')
}

function check(name: string): void {
  const output = mkdtempSync(join(tmpdir(), 'carve-public-types-'))
  try {
    const args = [
      compiler(name), 'src/index.ts', ...publicSources,
      '--declaration', '--emitDeclarationOnly', '--outDir', output,
      '--strict', '--skipLibCheck', 'false', '--noEmitOnError', '--module', 'ESNext', '--moduleResolution', 'Bundler',
      '--target', 'ES2022', '--lib', 'ES2022,DOM', '--types', 'node', '--allowImportingTsExtensions',
      '--verbatimModuleSyntax', '--exactOptionalPropertyTypes', '--noUncheckedIndexedAccess',
    ]
    const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
    if (result.stdout !== '') process.stdout.write(result.stdout)
    if (result.stderr !== '') process.stderr.write(result.stderr)
    if (result.error !== undefined) throw result.error
    if (result.status !== 0) throw new Error(`${name}: public declaration emit failed`)
    process.stdout.write(`${name}: public declaration emit passed\n`)
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
}

check('typescript')
check('typescript-5-9')
