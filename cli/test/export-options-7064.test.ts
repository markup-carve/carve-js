import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')

function cli(args: string[], input: string): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd: root, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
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

  it('resolves cross-references with the heading ids of --heading-ids (carve#7148)', () => {
    const source = '# Getting Started\n\nSee </#Getting-Started>.\n'
    expect(cli(['render', '--to', 'markdown', '--heading-ids', 'lower'], source))
      .toMatchObject({ status: 0, stdout: '# Getting Started\n\nSee </#Getting-Started>.\n' })
    expect(cli(['render', '--to', 'plain', '--heading-ids', 'lower'], source))
      .toMatchObject({ status: 0, stdout: 'Getting Started\n\nSee </#Getting-Started>.\n' })
  })

  it('refuses a source beyond the profile limit for an export', () => {
    const result = cli(['render', '--to', 'plain', '--profile', 'minimal'], 'x'.repeat(10_001))
    expect(result.status).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('the 10000 bytes the profile minimal accepts')
  })
})
