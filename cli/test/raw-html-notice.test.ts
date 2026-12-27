import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const main = join(import.meta.dirname, '../main.ts')
const NOTICE = 'carve: raw HTML escaped; pass --raw-html to allow it\n'
const SPAN_HTML = '<p>a &lt;b&gt;x&lt;/b&gt;</p>\n'
let dir = ''

function carve(...args: string[]): { status: number | null, stdout: string, stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [main, ...args], { cwd: dir, input: '', encoding: 'utf8' })
  return { status, stdout, stderr }
}

function notices(stderr: string): number {
  return stderr.split(NOTICE).length - 1
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'carve-raw-'))
  const files = {
    'block.crv': '```=html\n<b>x</b>\n```\n',
    'span.crv': 'a `<b>x</b>`{=html}\n',
    'main.crv': 'Top.\n\n{{ block.crv }}\n',
    'unreferenced.crv': 'Text.\n\n[^n]: note `<b>x</b>`{=html}\n',
    'referenced.crv': 'Text.[^n]\n\n[^n]: note `<b>x</b>`{=html}\n',
    'details.crv': '::: details\na `<b>x</b>`{=html}\n:::\n',
    'plain.crv': 'Plain `=html`.\n',
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
})

afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

describe('C2-H-052: the raw HTML line of render', () => {
  it('stands for raw HTML in an included file', () => {
    const result = carve('render', '--includes', 'main.crv')
    expect(result.stdout).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect([result.status, result.stderr]).toEqual([0, NOTICE])
    expect(notices(carve('render', '--no-includes', 'main.crv').stderr)).toBe(0)
  })

  it('stands for raw HTML in a footnote only where the footnote is written', () => {
    expect(carve('render', 'unreferenced.crv')).toEqual({ status: 0, stdout: '<p>Text.</p>\n', stderr: '' })
    expect(carve('render', 'referenced.crv').stderr).toBe(NOTICE)
  })

  it.each(['article', 'comment'])('is absent where the profile %s degraded the raw HTML', (profile) => {
    for (const file of ['block.crv', 'span.crv']) {
      const result = carve('render', '--profile', profile, file)
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('&lt;b&gt;x&lt;/b&gt;')
      expect(result.stderr).toContain('profile-construct-degraded')
      expect(notices(result.stderr)).toBe(0)
    }
  })

  it('comes before a report on standard error, which ends it (C2-T-015)', () => {
    const { stderr } = carve('render', '--report-includes', '-', 'span.crv')
    expect(notices(stderr)).toBe(1)
    expect(stderr).toMatch(/^carve: raw HTML escaped[^\n]*\n\{/)
  })

  it('is written when a later input stops the run', () => {
    const result = carve('render', 'span.crv', 'missing.crv', 'span.crv')
    expect([result.status, result.stdout]).toEqual([2, SPAN_HTML])
    expect(notices(result.stderr)).toBe(1)
    // C2-T-039: the failure opens standard error.
    expect(result.stderr).toMatch(/^carve\[input-unreadable\]: missing\.crv/)
    expect(notices(carve('render', 'plain.crv', 'missing.crv').stderr)).toBe(0)
    expect(notices(carve('render', 'missing.crv', 'span.crv').stderr)).toBe(0)
  })

  it('is written when a later input stops a run with --output', () => {
    const result = carve('render', '-o', 'out.html', 'span.crv', 'missing.crv')
    expect([result.status, result.stdout, notices(result.stderr)]).toEqual([2, '', 1])
    expect(readFileSync(join(dir, 'out.html'), 'utf8')).toBe(SPAN_HTML)
  })

  it.each(['--report-losses', '--output'])('comes after the failure of a file that %s cannot write', (flag) => {
    const result = carve('render', flag, 'missing/file', 'span.crv')
    expect([result.status, result.stdout, notices(result.stderr)]).toEqual([2, flag === '--output' ? '' : SPAN_HTML, 1])
    expect(result.stderr).toMatch(/^carve\[output-unwritable\]: /)
    expect(carve('render', '--report-includes', '-', '--report-losses', 'missing/file', 'span.crv').stderr)
      .toMatch(/^carve\[output-unwritable\]: /)
  })

  it('is written once for a raw block, a raw span and several inputs', () => {
    expect(carve('render', 'block.crv').stderr).toBe(NOTICE)
    expect(carve('render', 'span.crv')).toEqual({ status: 0, stdout: SPAN_HTML, stderr: NOTICE })
    expect(carve('render', 'span.crv', 'block.crv', 'plain.crv', 'span.crv').stderr).toBe(NOTICE)
  })

  it('is written for raw HTML in the slot of an extension', () => {
    const result = carve('render', '--extensions=["carve.details"]', 'details.crv')
    expect(result.stdout).toContain('<details')
    expect(result.stderr).toBe(NOTICE)
  })

  it('is absent with --raw-html, without raw HTML and for --to markdown', () => {
    expect(carve('render', '--raw-html', 'span.crv', 'block.crv').stderr).toBe('')
    expect(carve('render', 'plain.crv').stderr).toBe('')
    expect(notices(carve('render', '--to', 'markdown', 'span.crv').stderr)).toBe(0)
  })

  it('reads a tree with --from-ast like source', () => {
    for (const [file, stderr] of [['span', NOTICE], ['plain', ''], ['unreferenced', '']] as const) {
      writeFileSync(join(dir, `${file}.json`), carve('ast', `${file}.crv`).stdout)
      expect(carve('render', '--from-ast', `${file}.json`).stderr, file).toBe(stderr)
    }
    expect(carve('render', '--from-ast', '--raw-html', 'span.json').stderr).toBe('')
  })
})
