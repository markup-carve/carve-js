import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const main = process.env['CARVE_CLI_TEST_ENTRY'] ?? join(import.meta.dirname, '../main.ts')
const dir = mkdtempSync(join(tmpdir(), 'carve-stdout-'))
const file = join(dir, 'long.crv')
writeFileSync(file, 'a long line of text for the pipe\n\n'.repeat(20000))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function shell(script: string): { status: number | null, stderr: string } {
  const { status, stderr } = spawnSync('bash', ['-c', script, 'bash', process.execPath, main, file], { encoding: 'utf8' })
  return { status, stderr }
}

describe.skipIf(!existsSync('/dev/full'))('standard output that takes no more (C2-T-040)', () => {
  it.each(['render', 'fmt', 'ast'])('ends quietly where the reader of %s closed the pipe', (command) => {
    expect(shell(`set -o pipefail; "$1" "$2" ${command} "$3" | head -c 10 >/dev/null`)).toEqual({ status: 0, stderr: '' })
  }, 30_000)

  it.each(['render "$3"', 'fmt "$3"', '--version'])('fails for a full device with %s', (args) => {
    expect(shell(`"$1" "$2" ${args} >/dev/full`))
      .toEqual({ status: 2, stderr: 'carve[output-unwritable]: standard output: cannot be written\n' })
  }, 30_000)
})
