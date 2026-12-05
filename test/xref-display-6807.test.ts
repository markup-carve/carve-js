import { expect, it } from 'vitest'
import { render, renderWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph, text } from './support/tree.ts'

it('C2-H-096: title uses caption plain text and escapes it after selection', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'image', attrs: { id: 'fig' }, children: [{ type: 'image', src: 'x', alt: 'x' }],
      caption: { type: 'caption', children: [paragraph('Figure ', { type: 'caption_number' }, ': A & <B>')] },
    },
    paragraph({ type: 'xref', key: 'fig', namespace: 'heading', display: 'title' }),
  )
  expect(render(tree)).toContain('<a href="#fig">Figure 1</a>')
  expect(render(tree, { xrefDisplay: true })).toContain('<a href="#fig">A &amp; &lt;B&gt;</a>')
})

it('C2-H-201: the selected full caption text uses the derived-text budget', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'image', attrs: { id: 'fig' }, children: [{ type: 'image', src: 'x', alt: 'x' }],
      caption: { type: 'caption', children: [paragraph('Figure ', { type: 'caption_number' }, ': ', 'x'.repeat(1_000_100))] },
    },
    paragraph(text('See '), { type: 'xref', key: 'fig', namespace: 'heading', display: 'full' }),
  )
  const result = renderWithDiagnostics(tree, { xrefDisplay: true })
  expect(result.html).toContain('<a href="#fig">fig</a>')
  expect(result.diagnostics.map((entry) => entry.code)).toContain('derived-text-budget')
})

it('C2-H-096: title text follows smart typography and includes nested caption blocks', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'image', attrs: { id: 'fig' }, children: [{ type: 'image', src: 'x', alt: 'x' }],
      caption: { type: 'caption', children: [
        paragraph('Figure ', { type: 'caption_number' }, ': A ', { type: 'smart_punctuation', kind: 'em_dash', glyph: '—', source: '---' }),
        { type: 'block_quote', children: [paragraph('Nested details')] },
      ] },
    },
    paragraph({ type: 'xref', key: 'fig', namespace: 'heading', display: 'full' }),
  )
  expect(render(tree, { xrefDisplay: true })).toContain('<a href="#fig">Figure 1: A — Nested details</a>')
  expect(render(tree, { xrefDisplay: true, smartTypography: false }))
    .toContain('<a href="#fig">Figure 1: A --- Nested details</a>')
})
