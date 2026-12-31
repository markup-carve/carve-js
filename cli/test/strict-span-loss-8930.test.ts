import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const main = join(import.meta.dirname, '../main.ts')

it('carve#8930: --strict-losses passes a table without a header row where the span loss is allowed', () => {
  const args = ['render', '--to', 'markdown', '--strict-losses', '--allow-loss']
  const run = (code: string, input: string) => spawnSync(process.execPath, [main, ...args, code], { input, encoding: 'utf8' })
  const allowed = run('table-span-flattened', '| a |\n| ^ |\n')
  expect([allowed.status, allowed.stderr, allowed.stdout]).toEqual([0, '', '|  |\n| --- |\n| a |\n|  |\n'])
  const demoted = run('table-span-flattened', '| a |\n|= b |\n')
  expect(demoted.status).toBe(1)
  expect(demoted.stderr).toContain('2:1: error table-header-row-demoted ')
})
