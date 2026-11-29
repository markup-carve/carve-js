// Port of carve-php 0.1.18 tests/TestCase/CliTest.php::testStrictNonHtmlExitsOneNotFatal.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')
const input = '```\nunclosed'

function cli(args: string[]): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd: root, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('carve#7062: strict render of parse findings', () => {
  it('keeps exported Markdown output and fails without a category', () => {
    const result = cli(['render', '--to', 'markdown', '--strict', '-'])
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('```\nunclosed\n```\n')
    expect(result.stderr).toBe('')
  })

  it('applies the same entry gate to HTML, plain and ANSI, independent of the render-loss cap', () => {
    for (const target of ['html', 'plain', 'ansi']) {
      const result = cli(['render', '--to', target, '--strict', '--max-render-losses=0', '-'])
      expect(result.status, target).toBe(1)
      expect(result.stdout.length, target).toBeGreaterThan(0)
      expect(result.stderr, target).toBe('')
    }
  })
})
