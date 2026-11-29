import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { CarveOptionError } from '../../src/options.ts'
import { importDocument } from '../src/index.ts'

describe('carve#7026: Markdown and GFM dollar math is opt-in', () => {
  // Ports the default and explicit-math assertions of 0.1 test/markdown-migrate.test.ts, lines 79-110.
  it.each(['markdown', 'gfm'] as const)('%s keeps currency and dollar formulas literal by default', from => {
    for (const input of ['costs $5-$10 today', 'value $a+b$ here', '$$a+b$$']) {
      const result = importDocument(input, { from, constructs: true })
      expect(result.source, input).toBe(`${input}\n`)
      expect(render(result.source), input).toBe(`<p>${input}</p>`)
      expect(result.constructs?.some(entry => entry.node === 'math'), input).toBe(false)
    }
  })

  it.each(['markdown', 'gfm'] as const)('%s converts inline and display math when enabled', from => {
    expect(importDocument('value $a+b$ here', { from, math: true }).source).toBe('value $`a+b` here\n')
    expect(importDocument('$$\na+b\n$$', { from, math: true }).source).toBe('$$`a+b`\n')
  })

  it('does not apply the option to Djot, BBCode or HTML', () => {
    for (const from of ['djot', 'bbcode', 'html'] as const) {
      expect(() => importDocument('x', { from, math: true })).toThrow(CarveOptionError)
    }
    expect(() => importDocument('x', { from: 'markdown', math: 'yes' as never })).toThrow(CarveOptionError)
  })

  it('reports --math with an unsupported format as CLI usage, without a stack trace', () => {
    const cli = join(import.meta.dirname, '../src/cli.ts')
    const input = join(import.meta.dirname, '../README.md')
    const result = spawnSync(process.execPath, [cli, '--from', 'html', '--math', input], { encoding: 'utf8' })
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/^carve\[usage\]:/)
    expect(result.stderr).not.toContain('    at ')
  })
})
