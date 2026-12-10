#!/usr/bin/env node
// Runs every test file that holds a `perfIt` scaling test, one file at a time with CARVE_PERF set, across the root,
// CLI and upgrade suites. The everyday suite skips them (test/helpers/scaling.ts); engine.yml runs this on main.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(import.meta.dirname, '..')
// The CLI suite times the built entry where one exists, as the CLI test job does (cli/test-setup.mjs).
const builtCli = join(root, 'dist/cli.js')
const cliEnv = existsSync(builtCli) ? { CARVE_CLI_TEST_ENTRY: builtCli } : {}
const suites = [
  { cwd: '.', dir: 'test', args: [] },
  { cwd: '.', dir: 'cli/test', args: ['--config', 'cli/vitest.config.ts'], env: cliEnv },
  { cwd: 'upgrade', dir: 'test', args: ['--root', '.', '--config', 'vitest.config.ts'] },
]

function perfFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.test.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => /\bperfIt\(/.test(readFileSync(path, 'utf8')))
    .sort()
}

let total = 0
for (const suite of suites) {
  const cwd = join(root, suite.cwd)
  const files = perfFiles(join(cwd, suite.dir))
  if (files.length === 0) continue
  total += files.length
  const named = files.map((path) => relative(cwd, path))
  const args = ['vitest', 'run', '--no-file-parallelism', ...suite.args, ...named]
  console.log(`+ CARVE_PERF=1 npx ${args.join(' ')}`)
  const result = spawnSync('npx', args, { cwd, stdio: 'inherit', env: { ...process.env, ...suite.env, CARVE_PERF: '1' } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
if (total === 0) throw new Error('no perfIt test found')
console.log(`${total} files with scaling tests passed`)
