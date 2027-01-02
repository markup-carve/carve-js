import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')

function cli(args: string[], input: string): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd: root, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('render --to markdown --social (carve-php#6244)', () => {
  it('links a mention and a tag through the templates', () => {
    expect(cli(['render', '--to', 'markdown', '--social', '{"mentionUrl":"/people/{name}","tagUrl":"/t/{name}"}'], '@alice #bug\n'))
      .toMatchObject({ status: 0, stdout: '[@alice](/people/alice) [#bug](/t/bug)\n' })
  })

  it.each(['plain', 'ansi'])('is refused for %s, which writes no link', (target) => {
    const refused = cli(['render', '--to', target, '--social', '{"mentionUrl":"/people/{name}"}'], '@alice\n')
    expect(refused).toMatchObject({ status: 2, stdout: '' })
    expect(refused.stderr).toContain('option social')
  })
})
