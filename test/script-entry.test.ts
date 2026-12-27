import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { isMain } from '../scripts/is-main.mjs'

const repo = join(import.meta.dirname, '..')

it('a script runs the same through a symlinked checkout', () => {
  const link = join(mkdtempSync(join(tmpdir(), 'script-entry-')), 'checkout')
  symlinkSync(repo, link, 'dir')
  const tsx = join(repo, 'node_modules/tsx/dist/cli.mjs')
  const [real, linked] = [repo, link].map((root) =>
    spawnSync(process.execPath, [tsx, join(root, 'scripts/generate-case-fold-tables.ts')], { encoding: 'utf8' }))
  expect(linked?.stderr).toContain('usage: node scripts/generate-case-fold-tables.ts')
  expect(linked?.status).toBe(real?.status)
}, 20_000)

it('the entry check compares real paths and accepts a missing entry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'script-entry-'))
  const [file, other, link] = ['cli.mjs', 'other.mjs', 'link.mjs'].map((name) => join(dir, name)) as [string, string, string]
  writeFileSync(file, '')
  writeFileSync(other, '')
  symlinkSync(file, link)
  const url = pathToFileURL(file).href
  expect([file, link, other, join(dir, 'missing.mjs'), ''].map((entry) => isMain(url, entry))).toEqual([true, true, false, false, false])
})

it('every script takes its entry check from isMain()', () => {
  const found = ['scripts', 'lint', 'cli', 'public', 'import/scripts', 'proptest', 'upgrade/scripts'].flatMap((dir) =>
    readdirSync(join(repo, dir), { recursive: true, encoding: 'utf8' })
      .map((name) => join(dir, name).replaceAll('\\', '/'))
      .filter((path) => /\.m?[jt]s$/.test(path) && !path.includes('node_modules/') && path !== 'scripts/is-main.mjs')
      .filter((path) => /process\.argv\[1\]|import\.meta\.main\b/.test(readFileSync(join(repo, path), 'utf8'))))
  expect(found).toEqual([])
})
