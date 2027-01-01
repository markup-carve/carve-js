// C2-H-052: the line on standard error follows what the run escaped, not what its source holds (carve#8872).
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const main = join(import.meta.dirname, '../main.ts')
const NOTICE = 'carve: raw HTML escaped; pass --raw-html to allow it\n'
const BLOCK = 'Text.\n\n``` =html\n<b>x</b>\n```\n'
const SPAN = 'a `<b>x</b>`{=html}\n'
const dirs: string[] = []

function run(files: Record<string, string>, ...args: string[]): { status: number | null, stdout: string, stderr: string } {
  const cwd = mkdtempSync(join(tmpdir(), 'carve-8872-'))
  dirs.push(cwd)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text)
  const { status, stdout, stderr } = spawnSync(process.execPath, [main, 'render', ...args], { cwd, encoding: 'utf8' })
  return { status, stdout, stderr }
}

afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('the line about escaped raw HTML', () => {
  it.each([['a block', BLOCK], ['a span', SPAN], ['a span in a list', `- ${SPAN}- b\n`],
    ['a span in a table', '|= a |\n| `<b>`{=html} |\n'], ['a footnote', 'a[^n]\n\n[^n]: `<b>`{=html}\n'],
    ['an inline footnote', 'a^[`<b>`{=html}]\n']])('names %s', (_, source) => {
    const result = run({ 'a.crv': source }, 'a.crv')
    expect(result).toMatchObject({ status: 0, stderr: NOTICE })
    expect(result.stdout).toContain('&lt;b&gt;')
    expect(run({ 'a.crv': source }, '--raw-html', 'a.crv').stderr).toBe('')
    expect(run({ 'a.crv': source }, '--roundtrip', 'a.crv').stderr).toBe(NOTICE)
  })

  it('names raw HTML of an included file', () => {
    const files = { 'a.crv': '{{ b.crv }}\n', 'b.crv': BLOCK }
    const result = run(files, '--includes', 'a.crv')
    expect(result.stdout).toContain('&lt;b&gt;')
    expect(result).toMatchObject({ status: 0, stderr: NOTICE })
    expect(run(files, '--includes', '--raw-html', 'a.crv').stderr).toBe('')
  })

  it('leaves out a footnote that nothing refers to', () => {
    const source = 'a\n\n[^n]: `<b>x</b>`{=html}\n'
    const result = run({ 'a.crv': source }, 'a.crv')
    expect(result.stdout).not.toContain('&lt;b&gt;')
    expect(result.stderr).not.toContain(NOTICE)
  })

  it.each(['article', 'comment'])('leaves out what the profile %s degrades', (profile) => {
    for (const source of [BLOCK, SPAN]) {
      const result = run({ 'a.crv': source }, `--profile=${profile}`, 'a.crv')
      expect(result.status).toBe(0)
      expect(result.stderr).toContain('profile-construct-degraded')
      expect(result.stderr).not.toContain(NOTICE)
    }
  })

  it('stands once where a later file cannot be read', () => {
    const result = run({ 'a.crv': BLOCK, 'b.crv': SPAN }, 'a.crv', 'b.crv', 'missing.crv')
    expect(result.status).toBe(2)
    expect(result.stdout).toContain('&lt;b&gt;')
    expect(result.stderr.split(NOTICE)).toHaveLength(2)
    expect(result.stderr).toContain('carve[input-unreadable]: missing.crv')
    expect(run({ 'a.crv': 'a\n' }, 'a.crv', 'missing.crv').stderr).not.toContain(NOTICE)
  })

  it('reads a supplied tree as its render does', () => {
    const tree = (children: object[]): string => JSON.stringify({ type: 'document', astVersion: '3.0', children })
    const raw = { type: 'raw_block', format: 'html', value: '<b>x</b>\n' }
    expect(run({ 'a.json': tree([raw]) }, '--from-ast', 'a.json')).toMatchObject({ status: 0, stderr: NOTICE })
    expect(run({ 'a.json': tree([{ ...raw, format: 'latex' }]) }, '--from-ast', 'a.json').stderr).not.toContain(NOTICE)
  })
})
