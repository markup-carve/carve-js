// carve-js#6822: with `sourceLines`, the div around the fallback of an extension node carries its line (C2-H-016, C2-X-035).
import { describe, expect, it } from 'vitest'
import { codeCallouts, details, type ExtensionBundle, listTable, tocPlacement } from '../public/extensions.ts'
import { type DocumentNode, renderWithDiagnostics } from '../src/index.ts'

function fallback(input: string, bundle: ExtensionBundle, sourceLines = true): string {
  const { html, diagnostics } = renderWithDiagnostics(input, { extensions: bundle.extensions, sourceLines })
  expect(diagnostics.map(({ code }) => code), input).toEqual(['extension-fallback-rendered'])
  return html
}

describe('the source line on the div around an extension fallback', () => {
  it('stands last on the div of a claimed block', () => {
    expect(fallback('{.c}\n::: details\nd\n:::\n', details())).toBe(
      '<div class="c" data-source-line="1">\n  <p data-source-line="3">d</p>\n</div>')
    expect(fallback('{.c}\n::: details\nd\n:::\n', details(), false)).toBe('<div class="c">\n  <p>d</p>\n</div>')
  })

  it('stands on the div around a code callout and a placed table of contents', () => {
    expect(fallback('{.c}\n``` js\na <1>\n```\n1. x\n', codeCallouts()).split('\n')[0]).toBe('<div class="c" data-source-line="1">')
    expect(fallback('::: toc\n:::\n\n= A\n', tocPlacement()).split('\n')[0]).toBe('<div class="toc" data-source-line="1">')
  })

  it('replaces an authored key of that name and adds no div of its own', () => {
    expect(fallback('{data-source-line=9 .c}\n::: details\nd\n:::\n', details()).split('\n')[0]).toBe('<div class="c" data-source-line="1">')
    expect(fallback('::: details\nd\n:::\n', details())).toBe('<p data-source-line="2">d</p>')
    expect(fallback('{onclick=x}\n::: details\nd\n:::\n', details()).split('\n')[0]).toBe('<div data-source-line="1">')
  })

  it('stands on the div of a fallback that the standard renderer chooses', () => {
    const { extensions, renderers } = listTable()
    // The rows hold no table, so the renderer writes the fallback.
    const tree = (attrs: object): DocumentNode => ({ type: 'document', astVersion: '3.0',
      extensions: [{ name: 'carve.listTable', version: '1', required: false, slots: ['rows', 'caption'] }],
      children: [{ type: 'block_extension', name: 'carve.listTable', version: '1', children: [], ...attrs,
        pos: { startLine: 1, startColumn: 1, startOffset: 0, endLine: 1, endColumn: 2, endOffset: 1 },
        slots: { rows: [{ type: 'paragraph', children: [{ type: 'text', value: 'r' }] }] },
        fallback: [{ type: 'paragraph', children: [{ type: 'text', value: 'f' }] }] }] })
    const html = (attrs: object, sourceLines = true): string =>
      renderWithDiagnostics(tree(attrs), { extensions, renderers, sourceLines }).html
    expect(html({ attrs: { classes: ['c'] } })).toBe('<div class="c" data-source-line="1">\n  <p>f</p>\n</div>')
    expect(html({ attrs: { classes: ['c'] } }, false)).toBe('<div class="c">\n  <p>f</p>\n</div>')
    expect(html({})).toBe('<p>f</p>')
  })
})
