import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse, treesEqual } from '../../src/index.ts'
import staged from '../../data/conformance/merge-source-patch.json' with { type: 'json' }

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

describe('C2-T-065 carve merge --keep-layout (carve#7676)', () => {
  const table = '|= A |= B |\n|  x  |  y |\n\n'

  it('keeps the layout of ours outside the changed blocks and reads back to the merged tree', () => {
    const paths = files(`${table}middle\n\nz\n`, `${table}middle edited\n\nz\n`, `${table}middle\n\nw\n`)
    const plain = cli(['merge', ...paths])
    const kept = cli(['merge', '--keep-layout', ...paths])
    expect([plain.status, kept.status, kept.stderr]).toEqual([0, 0, ''])
    expect(plain.stdout).toBe('|= A |= B |\n| x | y |\n\nmiddle edited\n\nw\n')
    expect(kept.stdout.startsWith('|= A |= B |\n|  x  |  y |\n')).toBe(true)
    expect(treesEqual(parse(kept.stdout), parse(plain.stdout))).toBe(true)
  })

  it('writes ours byte for byte when the merge leaves its tree unchanged', () => {
    const ours = `${table}b\r\n`
    const kept = cli(['merge', '--keep-layout', ...files(`${table}a\n`, ours, `${table}a\n`)])
    expect(kept).toEqual({ status: 0, stdout: ours, stderr: '' })
  })

  it('falls back to the canonical output with one stderr line when no source patch exists', () => {
    const paths = files('# H\n\n> q\n\na\n', '# H\n\n> q\n\na\n', '---\n\n> q\n\na\n')
    const plain = cli(['merge', ...paths])
    const kept = cli(['merge', '--keep-layout', ...paths])
    expect([kept.status, kept.stdout]).toEqual([0, plain.stdout])
    expect(kept.stderr).toMatch(/^carve: merge --keep-layout wrote canonical output[^\n]*\n$/)
  })

  it('keeps the conflict path and refuses --json', () => {
    const conflict = cli(['merge', '--keep-layout', ...files('a\n', 'b\n', 'c\n')])
    expect([conflict.status, conflict.stdout]).toEqual([1, ''])
    expect(conflict.stderr.startsWith('carve[merge-conflict]:')).toBe(true)
    const refused = cli(['merge', '--keep-layout', '--json', ...files('a\n', 'a\n', 'a\n')])
    expect([refused.status, refused.stdout]).toEqual([2, ''])
    expect(refused.stderr).toBe('carve[usage]: --keep-layout cannot be combined with --json\n')
  })
})

interface CommandCase {
  id: string
  kind: string
  files?: Record<string, string>
  args?: string[]
  expectedStatus?: number
  expectedStdout?: string
  expectedStderr?: string
  expectedStderrCategory?: string
  expectedStdoutPrefix?: string
  expectedReadbackSource?: string
}

describe('C2-T-065 --keep-layout spec cases (CC-8116 to CC-8119)', () => {
  const cases: readonly CommandCase[] = staged.cases
  for (const entry of cases.filter((row) => row.args?.includes('--keep-layout') === true)) {
    it(entry.id, () => {
      const cwd = mkdtempSync(join(tmpdir(), 'carve-merge-spec-'))
      for (const [name, source] of Object.entries(entry.files ?? {})) writeFileSync(join(cwd, name), source)
      const result = cli(entry.args ?? [], undefined, cwd)
      expect(result.status).toBe(entry.expectedStatus)
      if (entry.expectedStdout !== undefined) expect(result.stdout).toBe(entry.expectedStdout)
      if (entry.expectedStderr !== undefined) expect(result.stderr).toBe(entry.expectedStderr)
      if (entry.expectedStderrCategory !== undefined) expect(result.stderr.startsWith(`carve[${entry.expectedStderrCategory}]:`)).toBe(true)
      if (entry.expectedStdoutPrefix !== undefined) expect(result.stdout.startsWith(entry.expectedStdoutPrefix)).toBe(true)
      if (entry.expectedReadbackSource !== undefined) {
        expect(treesEqual(parse(result.stdout), parse(entry.expectedReadbackSource))).toBe(true)
      }
    })
  }
})
