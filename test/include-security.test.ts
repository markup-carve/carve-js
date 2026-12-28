// Security and limits of include expansion (C2-N-011 to C2-N-014, C2-N-064 to C2-N-069): what an included file can
// reach, how much it can cost, and that it gets the treatment of the document that includes it.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { render, renderWithDiagnostics } from '../src/index.ts'
import { lint } from  '../lint/lint.ts'
import { INCLUDE_BYTES } from '../src/include-tables.ts'
import { type IncludeRequest } from '../src/include-settings.ts'
import { fileResolver } from '../cli/include-fs.ts'
import { includes, virtualResolver } from './support/includes.ts'

const dirs: string[] = []

afterAll(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function tree(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'carve-security-')))
  dirs.push(root)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  return root
}

function codes(src: string, options: Parameters<typeof renderWithDiagnostics>[1]): string[] {
  return renderWithDiagnostics(src, options).diagnostics.map((entry) => entry.code)
}

describe('containment', () => {
  it('C2-N-012, C2-N-013: traversal out of the root is refused before any test of existence', () => {
    const outside = tree({ 'secret.crv': 'TOP SECRET\n' })
    const root = join(outside, 'root')
    mkdirSync(root)
    const resolver = fileResolver(realpathSync(root))
    for (const path of ['../secret.crv', '../missing.crv', '../../../../../../etc/passwd', `${outside}/secret.crv`]) {
      const output = renderWithDiagnostics(`{{ ${path} }}`, { includes: resolver })
      expect(output.diagnostics.map((entry) => entry.code), path).toEqual(['include-outside-root', 'include-unresolved'])
      expect(output.html).not.toContain('SECRET')
    }
  })

  it('C2-N-012: a symbolic link inside the root that leads out of it is refused', () => {
    const outside = tree({ 'secret.crv': 'TOP SECRET\n' })
    const root = tree({})
    symlinkSync(join(outside, 'secret.crv'), join(root, 'inside.crv'))
    expect(codes('{{ inside.crv }}', { includes: fileResolver(root) })).toEqual(['include-outside-root', 'include-unresolved'])
  })

  it('C2-N-068: no message repeats a path or an error the resolver produced', () => {
    const root = tree({})
    const output = renderWithDiagnostics('{{ ../x.crv }}\n\n{{ nope.crv }}', { includes: fileResolver(root) })
    expect(JSON.stringify(output.diagnostics)).not.toContain(root)
  })
})

describe('limits', () => {
  it('C2-N-066: a cycle through three files is read once on its chain', () => {
    const calls: IncludeRequest[] = []
    const resolver = virtualResolver({ a: '{{ b }}\n', b: '{{ c }}\n', c: '{{ a }}\n' }, calls)
    expect(codes('{{ a }}', { includes: resolver })).toEqual(['include-cycle', 'include-unresolved'])
    expect(calls.map((call) => call.path)).toEqual(['a', 'b', 'c', 'a'])
  })

  it('C2-N-064: a chain 17 files deep stops at depth 16', () => {
    const files: Record<string, string> = {}
    for (let at = 1; at <= 17; at++) files[`d${at}`] = at === 17 ? 'bottom\n' : `{{ d${at + 1} }}\n`
    const calls: IncludeRequest[] = []
    const output = renderWithDiagnostics('{{ d1 }}', { includes: virtualResolver(files, calls) })
    expect(calls.length).toBe(16)
    expect(output.html).toBe('<p>{{ d17 }}</p>')
    expect(output.diagnostics.map((entry) => entry.code)).toEqual(['include-depth', 'include-unresolved'])
  })

  it('C2-N-065: the size cap of 8 MiB counts every text the resolver returns, the same file each time', () => {
    const half = 'x'.repeat(INCLUDE_BYTES / 2 - 1)
    const output = renderWithDiagnostics('{{ h }}\n\n{{ h }}\n\n{{ h }}', { includes: includes({ h: `${half}\n` }) })
    expect(output.diagnostics.map((entry) => entry.code)).toEqual(['include-budget', 'include-unresolved'])
    expect(output.html.endsWith('<p>{{ h }}</p>')).toBe(true)
  })

  it('C2-N-065: a single text past the cap is refused', () => {
    const output = renderWithDiagnostics('{{ big }}', { includes: includes({ big: 'x'.repeat(INCLUDE_BYTES + 1) }) })
    expect(output.diagnostics.map((entry) => entry.code)).toEqual(['include-budget', 'include-unresolved'])
  })

  it('C2-N-067: include 1,000 is the last that calls the resolver, the same file each time', () => {
    const run = (places: number) => {
      const calls: IncludeRequest[] = []
      const output = renderWithDiagnostics('{{ a }}\n\n'.repeat(places), { includes: virtualResolver({ a: 'x\n' }, calls) })
      return { calls: calls.length, codes: output.diagnostics.map((entry) => entry.code), message: output.diagnostics[0]?.message }
    }
    expect(run(1000)).toEqual({ calls: 1000, codes: [], message: undefined })
    expect(run(1001)).toEqual({ calls: 1000, codes: ['include-budget', 'include-unresolved'],
      message: 'Include "a" was not expanded: the document reaches the cap of 1000 includes.' })
  })

  it('C2-N-067: refused includes and the includes of included files count, and an earlier cause keeps its code', () => {
    const calls: IncludeRequest[] = []
    const resolver = virtualResolver({ a: '{{ b }}\n\n{{ gone }}\n', b: 'x\n' }, calls)
    const source = '{{ a @lines:5-2 }}\n\n{{ a }}\n\n{{ a @lines:5-2 }}\n\n{{ b }}'
    const output = renderWithDiagnostics(source, { includes: { resolver, count: 4 } })
    expect(calls.map((call) => call.path)).toEqual(['a', 'b', 'gone'])
    expect(output.diagnostics.filter((entry) => entry.channel === 'parse').map((entry) => entry.code))
      .toEqual(['include-option-invalid', 'include-not-found', 'include-option-invalid', 'include-budget'])
    expect(renderWithDiagnostics('{{ b }}', { includes: { resolver, count: 0 } }).html).toBe('<p>{{ b }}</p>')
  })

  it('C2-N-067: files that include each other end at the cap', () => {
    const names = Array.from({ length: 12 }, (_, at) => `f${at}`)
    const all = Object.fromEntries(names.map((name) => [name, `x\n\n${names.map((other) => `{{ ${other} }}\n\n`).join('')}`]))
    const chain = Object.fromEntries(names.map((name, at) => [name, `x\n\n${`{{ f${at + 1} }}\n\n`.repeat(8)}`]))
    for (const files of [all, chain]) {
      const calls: IncludeRequest[] = []
      render('{{ f0 }}', { includes: virtualResolver(files, calls) })
      expect(calls.length).toBeLessThanOrEqual(1000)
    }
  })

  it('C2-N-067: lint takes a lowered count', () => {
    const found = lint('{{ a }}\n\n{{ a }}', { includes: { ...includes({ a: 'x\n' }), count: 1 } })
    expect(found.map((entry) => [entry.code, entry.range?.startOffset])).toEqual([['include-budget', 9]])
  })

  it('C2-N-011: a file that is not text is refused, and no byte is replaced', () => {
    const root = tree({})
    writeFileSync(join(root, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]))
    writeFileSync(join(root, 'nul.crv'), Buffer.from('a\u0000b', 'utf8'))
    expect(codes('{{ image.png }}', { includes: fileResolver(root) })).toEqual(['include-non-text', 'include-unresolved'])
    expect(codes('{{ nul.crv }}', { includes: fileResolver(root) })).toEqual(['include-non-text', 'include-unresolved'])
    expect(render('{{ nul.crv }}', { includes: fileResolver(root) })).not.toContain('�')
  })
})

describe('included content is treated as the including document is', () => {
  const files = {
    'x.crv': '[click](javascript:alert(1)) <b>tag</b>\n\n```=html\n<script>alert(1)</script>\n```\n\n[ok](https://example.org)\n',
  }

  it('C2-N-069: the URL policy and the escaping of raw HTML apply to an included file', () => {
    expect(render('{{ x.crv }}', { includes: includes(files) }))
      .toBe(render('[click](javascript:alert(1)) <b>tag</b>\n\n```=html\n<script>alert(1)</script>\n```\n\n[ok](https://example.org)'))
    expect(render('{{ x.crv }}', { includes: includes(files) })).not.toContain('<script>')
  })

  it('C2-N-069: one urlPolicy and one rawHtml setting hold for the whole expanded tree', () => {
    const strict = render('{{ x.crv }}', { includes: includes(files), urlPolicy: { allow: ['mailto'] } })
    expect(strict).not.toContain('href="https://example.org"')
    const raw = render('{{ x.crv }}', { includes: includes(files), rawHtml: true })
    expect(raw).toContain('<script>alert(1)</script>')
  })

  it('C2-N-069, C2-H-165: a profile degrades the raw HTML that stands directly in an include', () => {
    const files = { a: '```=html\n<script>1</script>\n```\n', b: '{{ a }}\n' }
    const text = '<p>&lt;script&gt;1&lt;/script&gt;</p>'
    for (const source of ['{{ a }}', '{{ b }}', '::: x\n{{ a }}\n:::', '> {{ a }}\n>\n> x', 'x[^n]\n\n[^n]: {{ a }}\n\n    y']) {
      for (const rawHtml of [true, false]) {
        const { html, diagnostics } = renderWithDiagnostics(source, { profile: 'article', rawHtml, includes: includes(files) })
        expect(html).toContain(text)
        expect(html).not.toContain('<script>')
        expect(diagnostics.map((entry) => entry.code)).toEqual(['profile-construct-degraded'])
      }
    }
  })

  it('C2-N-077: a profile tests an include like any block: under minimal it degrades', () => {
    const output = renderWithDiagnostics('{{ x.crv }}', { includes: includes(files), profile: 'minimal' })
    expect(output.html).toBe('<p>{{ x.crv }}</p>')
  })
})
