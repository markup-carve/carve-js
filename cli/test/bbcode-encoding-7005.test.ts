import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const run = (script: string, args: string[], input?: Uint8Array): { status: number | null, stdout: string, stderr: string } => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, script), ...args], { input, encoding: 'utf8' })
  return { status, stdout, stderr }
}
const message = 'the input bytes are not well-formed UTF-8\n'

it('carve-js#7005, C2-T-078: malformed BBCode bytes are refused as import-input-invalid', () => {
  const bad = Buffer.from('[b]a\xff[/b]', 'latin1')
  expect(run('cli/main.ts', ['import', '--from', 'bbcode'], bad))
    .toEqual({ status: 2, stdout: '', stderr: `carve[import-input-invalid]: ${message}` })
  const file = join(mkdtempSync(join(tmpdir(), 'carve-')), 'a.bb')
  writeFileSync(file, bad)
  expect(run('import/src/cli.ts', ['--from', 'bbcode', file]))
    .toEqual({ status: 2, stdout: '', stderr: `carve[import-input-invalid]: ${file}: ${message}` })
})

it('C2-T-078: well-formed BBCode bytes import, and the other formats still decode with U+FFFD', () => {
  expect(run('cli/main.ts', ['import', '--from', 'bbcode'], Buffer.from('[b]ä€😀\uFFFD[/b]')))
    .toEqual({ status: 0, stdout: '*ä€😀\uFFFD*\n', stderr: '' })
  expect(run('cli/main.ts', ['import', '--from', 'html'], Buffer.from('<p>a\xff</p>', 'latin1')))
    .toMatchObject({ status: 0, stdout: 'a\uFFFD\n' })
})
