import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { type DocumentNode, wikiExtension, writeWithDiagnostics } from '../src/index.ts'

const losses = (document: DocumentNode): string[] => writeWithDiagnostics(document).diagnostics
  .filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path ?? '')

it('carve-js#5987: HTML math with a blank line reports one loss at the math node', () => {
  const html = '<p><span class="math display">\\[a\n\nb\\]</span></p>'
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path))
    .toEqual(['/children/0/children/0'])
})

it('reports the leaf through inline and block wrappers', () => {
  const samples = [
    ['<p><a href="u"><span class="math inline">\\(a\n\nb\\)</span></a></p>', '/children/0/children/0/children/0'],
    ['<p><em><span class="math inline">\\(a\n\nb\\)</span></em></p>', '/children/0/children/0/children/0'],
    ['<blockquote><p><span class="math inline">\\(a\n\nb\\)</span></p></blockquote>', '/children/0/children/0/children/0'],
    ['<p>x <span class="math inline">\\(a\n\nb\\)</span> y</p>', '/children/0/children/1'],
  ] as const
  for (const [html, path] of samples) {
    const result = importDocument(html, { from: 'html' })
    expect(result.diagnostics.filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path), html)
      .toEqual([path])
  }
})

it('keeps the loss at the leaf beside a long plain text sibling', () => {
  const html = `<p>${'alpha '.repeat(4000)}<a href="u"><span class="math inline">\\(a\n\nb\\)</span></a></p>`
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path))
    .toEqual(['/children/0/children/1/children/0'])
})

it('keeps an independent wrapper loss beside the leaf', () => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'section', children: [{ type: 'paragraph', children: [{ type: 'math', display: false, value: 'a\n\nb' }] }] },
  ] }
  expect(losses(document)).toEqual(['/children/0', '/children/0/children/0/children/0'])
})

it('does not report a blank-line leaf in an extension slot that writes only its fallback', () => {
  const document = { type: 'document', astVersion: '3.0',
    extensions: [{ name: 'org.example.n', version: '1', required: false, slots: ['s'] }],
    children: [{ type: 'block_extension', name: 'org.example.n', version: '1', children: [],
      slots: { s: [{ type: 'paragraph', children: [{ type: 'math', display: false, value: 'a\n\nb' }] }] },
      fallback: [{ type: 'paragraph', children: [{ type: 'text', value: 'safe' }] }],
    }],
  } as unknown as DocumentNode
  expect(losses(document)).toEqual(['/children/0'])
})

it('keeps the registered extension available to the attribution probe', () => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0',
    extensions: [{ name: 'carve.wiki', version: '1', required: true, slots: [] }],
    children: [{ type: 'paragraph', children: [{ type: 'math', display: false, value: 'a\n\nb' }] }],
  }
  const output = writeWithDiagnostics(document, { extensions: [wikiExtension] })
  expect(output.diagnostics.filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path))
    .toEqual(['/children/0/children/0'])
})

it('does not infer a readback loss when checking is disabled', () => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'section', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'other' }] }] },
    { type: 'paragraph', children: [{ type: 'math', display: false, value: 'a\n\nb' }] },
  ] }
  expect(writeWithDiagnostics(document, { check: false }).diagnostics
    .filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path)).toEqual(['/children/0'])
})

it('also attributes a blank line in code or literal inline to its leaf', () => {
  for (const type of ['code', 'literal_inline'] as const) for (const value of ['a\n\nb', 'a\r\n\r\nb']) {
    const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [{ type, value }] },
    ] }
    expect(losses(document), `${type} ${JSON.stringify(value)}`).toEqual(['/children/0/children/0'])
  }
})

it('finds each leaf when a CRLF value hides another structural mismatch', () => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [
      { type: 'math', display: false, value: 'a\n\nb' },
      { type: 'math', display: false, value: 'c\r\n\r\nd' },
    ] },
  ] }
  const diagnostics = writeWithDiagnostics(document).diagnostics
  expect(diagnostics.map(entry => [entry.code, entry.path])).toEqual([
    ['structure-unspellable', '/children/0/children/0'],
    ['structure-unspellable', '/children/0/children/1'],
  ])
})

it('attributes every occurrence when the tree reuses one math object', () => {
  const math = { type: 'math' as const, display: false, value: 'a\n\nb' }
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [math] }, { type: 'paragraph', children: [math] },
  ] }
  expect(losses(document)).toEqual(['/children/0/children/0', '/children/1/children/0'])
})
