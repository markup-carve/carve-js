import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'

it.each(['a\n%% c\nb', 'a\nb', 'a\n\nb'])('reports only the missing stanza code for %j', value => {
  const html = `<div class="line-block" data-carve-line-block=""><p><code>${value}</code></p></div>`
  const result = importDocument(html, { from: 'html' })
  expect(result.source).toBe(`::: |\n\`${value}\`\n:::\n`)
  expect(result.diagnostics).toEqual([expect.objectContaining({
    code: 'structure-unspellable', path: '/children/0/children/0/children/0',
  })])
})

it.each([':::', ' ::::', '%%%'])('keeps a stanza fence %j from consuming following content', fence => {
  const html = `<div class="line-block" data-carve-line-block=""><p><code>a\n${fence}\nb</code></p></div><p>outside</p>`
  const result = importDocument(html, { from: 'html' })
  expect(parse(result.source).children.map(node => node.type)).toEqual(['line_block', 'paragraph'])
  expect(result.diagnostics.map(entry => entry.code)).toEqual(['structure-unspellable'])
})

it('does not report displaced stanza lines that survive the code loss', () => {
  const html = '<div class="line-block" data-carve-line-block=""><p><code>a\n%% c\nb</code><br>after</p></div>'
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/0/children/0'])
})

it('does not enter an omitted image description on a stanza line', () => {
  const result = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
    { type: 'line_block', children: [{ type: 'line', children: [
      { type: 'image', src: 'u', alt: 'x', longDescription: [
        { type: 'paragraph', children: [{ type: 'code', value: 'a\nb' }] },
      ] },
    ] }] },
  ] })
  expect(result.diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/0/children/0/longDescription'])
})

it('probes proxy and inherited stanza children without changing the original', () => {
  class SuppliedDocument {
    readonly type = 'document'
    readonly astVersion = '3.0'
    get children(): DocumentNode['children'] {
      return [{ type: 'line_block', children: [{ type: 'line', children: [{ type: 'code', value: 'a\nb' }] }] }]
    }
  }
  const doc = new SuppliedDocument()
  for (const tree of [doc, new Proxy(doc, {})]) {
    const result = writeWithDiagnostics(tree)
    expect(result.diagnostics.map(entry => entry.path)).toEqual(['/children/0/children/0/children/0'])
  }
})

it('retains the independent image warning between interrupted spans', () => {
  const code = { type: 'code', value: 'a\n%% c' } as const
  const result = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
    { type: 'line_block', children: [
      { type: 'line', children: [code] },
      { type: 'line', children: [{ type: 'text', value: 'after' }] },
      { type: 'line', children: [{ type: 'image', src: 'u' }] },
      { type: 'line', children: [code] },
    ] },
  ] })
  expect(result.diagnostics.map(entry => entry.code)).toEqual([
    'structure-unspellable', 'image-alt-unknown', 'structure-unspellable',
  ])
})

it('repairs a paragraph independently when it reuses stanza code', () => {
  const code = { type: 'code', value: 'a\n%% c\nb' } as const
  const result = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
    { type: 'line_block', children: [{ type: 'line', children: [code] }] },
    { type: 'paragraph', children: [code] },
  ] })
  expect(result.source).toBe('::: |\n`a\n%% c\nb`\n:::\n\n`a %% c\nb`\n')
  expect(result.diagnostics.map(entry => entry.path)).toEqual([
    '/children/0/children/0/children/0', '/children/1/children/0/value',
  ])
})

it('does not attribute stanza losses to a flattened caption', () => {
  const result = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'u', alt: 'x' }], caption: { type: 'caption', children: [
      { type: 'line_block', children: [{ type: 'line', children: [{ type: 'code', value: 'a\nb' }] }] },
    ] } },
  ] })
  expect(result.diagnostics.map(entry => entry.path)).not.toContain('/children/0/caption/children/0/children/0/children/0')
})
