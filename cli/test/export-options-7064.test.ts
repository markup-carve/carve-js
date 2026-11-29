import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')

function cli(args: string[], input: string): { status: number | null, stdout: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd: root, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout }
}

describe('export command options', () => {
  it('passes the profile to the plain exporter', () => {
    expect(cli(['render', '--to', 'plain', '--profile', 'minimal'], '![a](x.png)\n'))
      .toMatchObject({ status: 0, stdout: '[img: a]\n' })
  })

  it('turns ANSI colors off while keeping layout', () => {
    expect(cli(['render', '--to', 'ansi', '--no-color'], '= Title\n\nSee </#Title>.\n'))
      .toMatchObject({ status: 0, stdout: 'Title\n═════\n\nSee Title.\n' })
  })
})
