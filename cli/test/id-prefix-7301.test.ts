import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')

function cli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd: root, input: '= T\n\n[x](#T)\n', encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('render --id-prefix', () => {
  it('maps ids and same-document fragments using literal flag text', () => {
    expect(cli(['render', '--id-prefix', 'user-1-'])).toMatchObject({
      status: 0,
      stdout: '<section id="user-1-T">\n  <h1>T</h1>\n  <p><a href="#user-1-T">x</a></p>\n</section>\n',
    })
  })

  it('refuses unsafe values and non-HTML exports', () => {
    expect(cli(['render', '--id-prefix', 'bad%']).stderr).toMatch(/^carve\[usage\]:/)
    expect(cli(['render', '--to', 'markdown', '--id-prefix', 'u-']).stderr).toMatch(/^carve\[usage\]:/)
  })
})
