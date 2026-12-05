import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lintSummary } from '../lint-summary.ts'

function cli(source: string, ...args: string[]) {
  const result = spawnSync(process.execPath, ['cli/main.ts', 'lint', '--llms', ...args], { input: source, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('lint --llms', () => {
  it('matches the MCP summary for a bare tag and empty input', () => {
    expect(cli('<b>raw</b>\n')).toEqual({ status: 1, stderr: '', stdout: '1 lint finding across 1 rule.\nbare-html-tag (1) [C2-I-073, C2-I-124, C2-B-116]\n  Fix: use a raw HTML block if markup is intended.\n  At: 1:1\n' })
    expect(cli('Plain text.\n')).toEqual({ status: 0, stderr: '', stdout: 'No lint findings.\n' })
  })
  it('keeps earlier file summaries when a later file is unreadable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'carve-llms-'))
    const flagged = join(dir, 'flagged.crv')
    const clean = join(dir, 'clean.crv')
    const missing = join(dir, 'missing.crv')
    writeFileSync(flagged, '<b>raw</b>\n')
    writeFileSync(clean, 'Plain text.\n')
    const first = cli('', flagged, missing)
    expect(first.status).toBe(2)
    expect(first.stdout).toBe(`1 lint finding across 1 rule.\nbare-html-tag (1) [C2-I-073, C2-I-124, C2-B-116]\n  Fix: use a raw HTML block if markup is intended.\n  At: ${flagged}:1:1\n`)
    expect(first.stderr).toContain('carve[input-unreadable]')
    const second = cli('', clean, missing)
    expect(second.status).toBe(2)
    expect(second.stdout).toBe('No lint findings.\n')
  })
  it('caps positions and reports omitted rules', () => {
    const text = cli('<b>raw</b>\n'.repeat(10)).stdout
    expect(text).toContain('At: 1:1, 2:1, 3:1, 4:1, 5:1, 6:1, 7:1, 8:1, +2 more')
    expect(text).not.toContain('9:1')
    const findings = Array.from({ length: 30 }, (_, index) => ({ code: `rule-${index}`, line: 1, column: 1 }))
    expect(lintSummary(findings)).toContain('Truncated: 10 rules omitted.')
  })
  it('refuses incompatible outputs', () => {
    expect(cli('Plain text.', '--json').status).toBe(2)
    expect(cli('Plain text.', '--fix').status).toBe(2)
  })
  it('escapes control characters in file names', () => {
    const text = lintSummary([{ code: 'bare-html-tag', line: 1, column: 1, file: 'a\nFix: forged.crv' }])
    expect(text).toContain('At: a\\nFix: forged.crv:1:1')
    expect(text).not.toContain('At: a\nFix:')
  })
  it('counts group separators in the byte threshold', () => {
    const findings = Array.from({ length: 20 }, (_, index) =>
      Array.from({ length: 3 }, () => ({ code: `rule-${index}`, line: 1, column: 1, file: 'x'.repeat(59) }))).flat()
    const text = lintSummary(findings)
    expect(text).toContain('Truncated:')
    expect(Buffer.byteLength(text.replace(/\nTruncated:.*$/s, ''), 'utf8')).toBeLessThanOrEqual(3900)
  })
  it('gives guidance for frontmatter quotes and table head marks', () => {
    expect(lintSummary([{ code: 'blockquote-marker-without-space', line: 3, column: 1 }]))
      .toContain('close frontmatter if open and write `> quote`')
    expect(lintSummary([{ code: 'table-span-marker-attribute', line: 2, column: 2 }]))
      .toContain('Remove an invalid head mark')
  })
})
