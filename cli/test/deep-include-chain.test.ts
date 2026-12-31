import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const quotes = '> '.repeat(199)
let dir = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'carve-deep-'))
  // The chain of 5 files starts at l12, the one of 17 at l0.
  for (let at = 0; at < 17; at++) {
    writeFileSync(join(dir, `l${at}.crv`), `${quotes}lead${at}\n${quotes.trimEnd()}\n${quotes}${at < 16 ? `{{ l${at + 1}.crv }}` : 'end'}\n`)
  }
})
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

function cli(...args: string[]): { status: number | null, stdout: string, stderr: string } {
  return spawnSync(process.execPath, [join(import.meta.dirname, '../main.ts'), ...args], {
    encoding: 'utf8', cwd: dir, maxBuffer: 1 << 28,
  })
}

describe('a chain of 17 included files with 199 nested quotes each', () => {
  it.each([[[]], [['--envelope']], [['--view', 'render']], [['--no-positions']]])('ast writes JSON with %j', (flags) => {
    const result = cli('ast', ...flags, 'l0.crv')
    expect([result.status, result.stderr]).toEqual([0, ''])
    expect(result.stdout.split('"block_quote"')).toHaveLength(3384)
    expect(() => { JSON.parse(result.stdout) }).not.toThrow()
  }, 60_000)

  it.each(['l12.crv', 'l0.crv'])('flatten refuses %s, since one file cannot nest that deep (C2-T-048)', (file) => {
    const result = cli('flatten', file)
    expect([result.status, result.stdout]).toEqual([1, ''])
    expect(result.stderr).toBe(`carve[flatten-changed]: ${file}: one file would render differently; ` +
      'the included files together are nested deeper than one file can be\n')
  }, 60_000)
})
