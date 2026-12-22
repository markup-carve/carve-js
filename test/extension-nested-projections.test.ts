import { expect, it } from 'vitest'
import { citations, colorSwatch, details } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/api.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { box } from './extension-reference-fixture.ts'

it('matches nested fallback ancestors within their own claim after an outer copy', () => {
  const panel: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const source = ':::details\n::::box\n= [Title][r]\n\nsee ^[a [link][r]]\n::::\n:::\n\n[see][Title]\n\n[r]: /url'
  const { html } = renderWithDiagnostics(source, {
    extensions: [panel, ...details().extensions], renderers: {
      ...details().renderers, 'test.box': { version: '1', render: (node, host) => host.blocks(node.fallback ?? []) },
    },
  })
  expect(html).toContain('id="Title"')
  expect(html).toContain('href="#Title"')
  expect(html).toContain('id="fnref1"')
  expect(html).toContain('href="#fnref1"')
})

it('preserves the authored path and range when a declining transform causes loss replay', () => {
  const source = '{$s}: See [x](javascript:x)\n\nHi {{ $s }}\n\n:color[[a][a]]\n\n[a]: /url'
  const colors = colorSwatch()
  const original = renderWithDiagnostics(source, colors)
  const replay = renderWithDiagnostics(source, {
    ...colors, extensions: [...colors.extensions, ...citations().extensions],
  })
  const denied = original.diagnostics.find(d => d.code === 'destination-denied')
  expect(denied?.path).toBe('/children/0/children/1/href')
  expect(denied?.range).toBeDefined()
  expect(replay.diagnostics.find(d => d.code === 'destination-denied')).toEqual(denied)
})

it('discovers edited inline note bodies while writing a named endnote', () => {
  const source = 'see[^n]\n\n[^n]: :box[^[go [link][r]]]\n\n[r]: /url'
  const result = renderWithDiagnostics(source, {
    extensions: [box(true)], renderers: { 'test.box': { version: '1', render: (node, host) => {
      if (node.type !== 'inline_extension') throw new Error('Expected inline box')
      const body = node.fallback ?? []
      const note = body.find(child => child.type === 'inline_footnote')
      const link = note?.children.find(child => child.type === 'link')
      if (link) link.href = '/changed'
      return host.inlines(body)
    } } },
  })
  expect(result.html).toContain('<a href="/changed">link</a>')
  expect(result.html).toContain('href="#fnref2"')
})
