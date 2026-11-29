import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

function imported(from: 'markdown' | 'gfm', math: boolean, input: string): string {
  const args = ['cli/main.ts', 'import', `--from=${from}`, ...(math ? ['--math'] : [])]
  const result = spawnSync(process.execPath, args, { input, encoding: 'utf8' })
  expect(result.status).toBe(0)
  return result.stdout
}

describe('carve#7026 CLI import math option', () => {
  it.each(['markdown', 'gfm'] as const)('%s leaves dollars literal unless --math is set', from => {
    expect(imported(from, false, 'costs $5-$10 today\nvalue $a+b$ here\n'))
      .toBe('costs $5-$10 today\nvalue $a+b$ here\n')
    expect(imported(from, true, 'value $a+b$ here\n')).toBe('value $`a+b` here\n')
  })
})
