import { describe, expect, it } from 'vitest'
import { parse, render, renderWithDiagnostics } from '../../src/index.ts'
import { roundTrip } from '../scripts/roundtrip-harness.ts'
import { importDocument } from '../src/index.ts'

const body = '---\ntitle: Doc\n---'
const wrap = (text: string): string => `<template data-carve-frontmatter>${text}</template>`
const read = (html: string) => importDocument(html, { from: 'html' })

describe('C2-H-226 and C2-H-227 frontmatter templates', () => {
  it('carries leading YAML only when roundtrip is on', () => {
    const source = `${body}\n\nBody.\n`
    const html = `${wrap(body)}\n<p>Body.</p>`
    expect(render(source)).toBe('<p>Body.</p>')
    expect(render(source, { roundtrip: true })).toBe(html)
    expect(read(html).source).toBe(source)
  })

  it('preserves attributes and opaque text without creating an HTML target', () => {
    const toml = '{#meta .local :en k=v}\n---toml\nx = 1\n---'
    const json = '---json\n{"s":"< & </template>"}\n---'
    const source = `= Part\n\n${toml}\n\n${json}\n\n---yaml\nx\n---\n`
    const html = render(parse(source), { roundtrip: true })
    expect(html).toContain(`  ${wrap(toml)}\n  ${wrap('---json\n{"s":"&lt; &amp; &lt;/template&gt;"}\n---')}`)
    expect(html).toContain('  <template data-carve-frontmatter>---yaml')
    expect(html).not.toContain('id="meta"')
    expect(read(html).source).toBe(source)
  })

  it('retains a language-only attribute line and reads multiple blocks in place', () => {
    const source = '{:en}\n---yaml\nk: v\n---'
    expect(render(source, { roundtrip: true })).toBe(wrap(source))
    expect(read(wrap(source)).source).toBe(`${source}\n`)
    const pair = `${source}\n\n---toml\n---`
    expect(read(`<p>A</p>${wrap(pair)}<p>B</p>`).source).toBe(`A\n\n${pair}\n\nB\n`)
  })

  it.each([
    wrap(''), wrap(`${body}\n\nBody.`), wrap('---\n<b>Doc</b>\n---'),
    `<div>${wrap(body)}</div>`, `<p>${wrap(body)}</p>`, `<section>${wrap(body)}</section>`,
    `<template data-carve-frontmatter data-carve-snippets>${body}</template>`,
  ])('rejects the whole carrier in %s', html => {
    const result = read(html)
    expect(result.tree.children.some(child => child.type === 'frontmatter')).toBe(false)
    expect(result.diagnostics.map(entry => entry.code)).toContain('import-carrier-ignored')
  })

  it('separates templates from neighboring image runs', () => {
    const source = `${body}\n\n![alt](/image)\n\n---yaml\nx\n---\n`
    const html = render(source, { roundtrip: true })
    expect(read(html).source).toBe(source)
    expect(importDocument(html, { from: 'html', rawHtml: true }).source).toBe(source)
  })

  it('keeps rejected templates inline and reports carriers on other raw elements', () => {
    expect(read(`a${wrap('bad')}b`).source).toBe('ab\n')
    for (const html of ['<iframe data-carve-frontmatter>x</iframe>', '<p>a<iframe data-carve-frontmatter>x</iframe>b</p>']) {
      const result = importDocument(html, { from: 'html', rawHtml: true })
      expect(result.diagnostics.map(d => d.code)).toEqual(['import-carrier-ignored'])
    }
  })

  it('reports extra carriers without discarding valid metadata', () => {
    const result = read(`<template data-carve-frontmatter data-carve-generated-id data-carve-raw>${body}</template>`)
    expect(result.source).toBe(`${body}\n`)
    expect(result.diagnostics.map(d => d.code)).toEqual(['import-carrier-ignored', 'import-carrier-ignored'])
  })

  it('uses the ordinary raw HTML policy on a rejected carrier', () => {
    const result = importDocument(wrap('<b>note</b>'), { from: 'html', rawHtml: true })
    expect(result.tree.children).toMatchObject([{ type: 'raw_block', value: '<template><b>note</b></template>\n' }])
    expect(result.diagnostics.map(d => d.code)).toEqual(['import-carrier-ignored'])
  })

  it('keeps source attributes when projecting HTML losses', () => {
    expect(roundTrip('{.a .a style="color: red"}\n---yaml\nx\n---\n\n%% note\n').equal).toBe(true)
  })

  it('reports the writer loss for an unspellable supplied format', () => {
    const tree = parse(body)
    const first = tree.children[0]
    if (first?.type === 'frontmatter') first.format = 'x-y'
    expect(renderWithDiagnostics(tree, { roundtrip: true }).diagnostics.map(d => d.code)).toContain('structure-unspellable')
  })
})
