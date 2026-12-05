import { expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { documentOf, paragraph, text } from './support/tree.ts'

it('C2-B-207, C2-H-096: a later caption mark numbers its target and preserves prior title text', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'math', attrs: { id: 'e1' }, children: [{ type: 'math', display: true, value: 'E=mc^2' }],
      caption: { type: 'caption', children: [paragraph('Intro'), paragraph('Equation ', { type: 'caption_number' }, ': Mass')] },
    },
    paragraph(text('See '), { type: 'xref', namespace: 'heading', key: 'e1', display: 'title' }, text('.')),
  )
  expect(render(tree, { xrefDisplay: true })).toContain('<p>See <a href="#e1">Intro Mass</a>.</p>')
})

it('C2-H-096: caption block edges contribute one joining space', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'math', attrs: { id: 'e2' }, children: [{ type: 'math', display: true, value: 'x' }],
      caption: { type: 'caption', children: [paragraph('Intro '),
        paragraph('Equation ', { type: 'caption_number' }, ': Mass '), paragraph(' Final ')] },
    },
    paragraph({ type: 'xref', namespace: 'heading', key: 'e2', display: 'title' }),
  )
  expect(render(tree, { xrefDisplay: true })).toContain('<a href="#e2">Intro Mass Final </a>')
})

it('C2-H-096: a title keeps whitespace at its outer edge', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'math', attrs: { id: 'e3' }, children: [{ type: 'math', display: true, value: 'x' }],
      caption: { type: 'caption', children: [paragraph('Equation ', { type: 'caption_number' }, ': Mass  ')] },
    },
    paragraph({ type: 'xref', namespace: 'heading', key: 'e3', display: 'title' }),
  )
  expect(render(tree, { xrefDisplay: true })).toContain('<a href="#e3">Mass  </a>')
})

it('C2-H-096: an empty caption block contributes its joining space', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'math', attrs: { id: 'e4' }, children: [{ type: 'math', display: true, value: 'x' }],
      caption: { type: 'caption', children: [paragraph('Equation ', { type: 'caption_number' }, ': A'), paragraph(''), paragraph('B')] },
    },
    paragraph({ type: 'xref', namespace: 'heading', key: 'e4', display: 'title' }),
  )
  expect(render(tree, { xrefDisplay: true })).toContain('<a href="#e4">A  B</a>')
})

it('C2-B-207, C2-H-096: a heading mark selects the caption number before a later paragraph mark', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'math', attrs: { id: 'e1' }, children: [{ type: 'math', display: true, value: 'E=mc^2' }],
      caption: { type: 'caption', children: [
        { type: 'heading', level: 1, children: [text('Heading '), { type: 'caption_number', n: 9 }, text(': Extra')] },
        paragraph('Equation ', { type: 'caption_number', n: 1 }, ': Mass'),
      ] },
    },
    paragraph({ type: 'xref', namespace: 'heading', key: 'e1', display: 'title' }),
  )
  expect(render(tree, { xrefDisplay: true })).toBe('<figure id="e1">\n' +
    '  <p><span class="math display" role="math">\\[E=mc^2\\]</span></p>\n' +
    '  <figcaption>\n' +
    '    <h1 id="Heading-Extra">Heading 1: Extra</h1>\n' +
    '    <p>Equation #: Mass</p>\n' +
    '  </figcaption>\n' +
    '</figure>\n' +
    '<p><a href="#e1">Extra Equation : Mass</a></p>')
})

it('C2-A-135: clearing a caption number still reserves its authored id', () => {
  const tree = documentOf(
    { type: 'paragraph', role: 'math', children: [{ type: 'math', display: true, value: 'x' }], caption: { type: 'caption', children: [
      paragraph('Figure ', { type: 'caption_number', n: 9, attrs: { id: 'Heading' } }, ': A'),
    ] } },
    { type: 'heading', level: 1, children: [text('Heading')] },
  )
  expect(render(tree)).toContain('<section id="Heading-2">')
})

it('C2-H-096: an xref to a numbered caption heading includes its resolved number', () => {
  const tree = documentOf(
    {
      type: 'paragraph', role: 'math', children: [{ type: 'math', display: true, value: 'x' }],
      caption: { type: 'caption', children: [
        { type: 'heading', level: 1, children: [text('Heading '), { type: 'caption_number', n: 9 }, text(': Extra')] },
        paragraph('Equation ', { type: 'caption_number', n: 1 }, ': Mass'),
      ] },
    },
    paragraph({ type: 'xref', namespace: 'heading', key: 'Heading-Extra' }),
  )
  expect(render(tree)).toContain('<a href="#Heading-Extra">Heading 1: Extra</a>')
})
