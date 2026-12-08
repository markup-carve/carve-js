import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const command = join(root, 'cli/main.ts')

function files(base: string, ours: string, theirs: string): string[] {
  const directory = mkdtempSync(join(tmpdir(), 'carve-merge-case-'))
  return [base, ours, theirs].map((source, index) => {
    const path = join(directory, `${index}.crv`)
    writeFileSync(path, source)
    return path
  })
}

function cli(args: readonly string[], input?: string, cwd = root): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [command, ...args], { cwd, encoding: 'utf8', input })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('C2-T-065 carve merge', () => {
  it('C2-T-007: merge is the command whatever files the directory holds; render names a file merge', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'carve-merge-filename-'))
    writeFileSync(join(cwd, 'merge'), 'a\n')
    expect(cli(['merge'], undefined, cwd)).toEqual({ status: 2, stdout: '', stderr: 'carve[usage]: merge takes three file paths\n' })
    expect(cli(['render', 'merge'], undefined, cwd)).toEqual({ status: 0, stdout: '<p>a</p>\n', stderr: '' })
    const paths = files('a\n', 'b\n', 'a\n')
    expect(cli(['merge', ...paths], undefined, cwd)).toEqual({ status: 0, stdout: 'b\n', stderr: '' })
    expect(cli(['merge', '--json', ...paths], undefined, cwd).status).toBe(0)
  })

  it('writes canonical source for clean merges and JSON for both outcomes', () => {
    const equal = files('a\n', 'a\n', 'a\n')
    expect(cli(['merge', ...equal])).toEqual({ status: 0, stdout: 'a\n', stderr: '' })
    const oneSide = files('a\n', 'b\n', 'a\n')
    expect(cli(['merge', ...oneSide])).toEqual({ status: 0, stdout: 'b\n', stderr: '' })
    const inserted = files('a\n', 'a\n\nb\n', 'a\n\nc\n')
    expect(cli(['merge', ...inserted])).toEqual({ status: 0, stdout: 'a\n\nb\n\nc\n', stderr: '' })
    const json = cli(['merge', '--json', ...equal])
    expect(json.status).toBe(0)
    expect(JSON.parse(json.stdout)).toMatchObject({ status: 'merged', tree: { astVersion: '3.0' }, conflicts: [] })
    expect(json.stdout.endsWith('\n')).toBe(true)
  })

  it('reports a structural conflict without a partial tree', () => {
    const paths = files('a\n', 'b\n', 'c\n')
    const plain = cli(['merge', ...paths])
    expect([plain.status, plain.stdout]).toEqual([1, ''])
    expect(plain.stderr.startsWith('carve[merge-conflict]:')).toBe(true)
    const json = cli(['merge', '--json', ...paths])
    expect(json.status).toBe(1)
    expect(json.stderr.startsWith('carve[merge-conflict]:')).toBe(true)
    expect(JSON.parse(json.stdout)).toMatchObject({ status: 'conflicted', tree: null,
      conflicts: [{ reason: 'both-changed' }] })
  })

  it('uses status 2 for missing input, bad arity and bad flags', () => {
    const paths = files('a\n', 'b\n', 'c\n')
    const missing = cli(['merge', '/a/path/that/does/not/exist', paths[1]!, paths[2]!])
    expect([missing.status, missing.stdout]).toEqual([2, ''])
    expect(missing.stderr.startsWith('carve[input-unreadable]:')).toBe(true)
    for (const args of [paths.slice(0, 2), [...paths, paths[0]!], ['-', ...paths.slice(1)],
      ['--write', ...paths], ['--bad-option', ...paths]]) {
      const result = cli(['merge', ...args])
      expect([result.status, result.stdout], args.join(' ')).toEqual([2, ''])
      expect(result.stderr.startsWith('carve[usage]:'), args.join(' ')).toBe(true)
    }
  })

  it('keeps standard input support for the existing diff command', () => {
    const [same] = files('a\n', 'b\n', 'c\n')
    expect(cli(['diff', '-', same!], 'a\n')).toEqual({ status: 0, stdout: '', stderr: '' })
  })
})
