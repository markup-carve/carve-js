import { describe, expect, it } from 'vitest'
import type { Block, CaptionNode, DocumentNode, Inline } from '../src/ast.ts'
import { formatWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'

const LINK = '<a href="https://a.b">https://a.b</a>'
const reference = (id: number): string => `<a id="fnref${id}" href="#fn${id}" role="doc-noteref"><sup>${id}</sup></a>`
const note = (id: number): string =>
  `<li id="fn${id}"><p>note<a href="#fnref${id}" role="doc-backlink" aria-label="Back to reference">↩</a></p></li>`
const QUOTE = `<blockquote><p><span class="mention"><strong>@u</strong></span>#tag@u_e_x<mark>m</mark>word…<em>i</em><mark>m</mark><a href="u">l</a>
<span id="i">s</span><span class="tag"><strong>#tag</strong></span>${reference(1)}${LINK}*<sub>s</sub>
x@u@u*${reference(2)}*${LINK}${LINK}
${reference(3)}<sub>s</sub><span class="math inline">\\(m\\)</span><strong>b</strong> …</p></blockquote>`
const NOTES = `<section role="doc-endnotes" aria-label="Footnotes"><hr><ol>${note(1)}${note(2)}${note(3)}</ol></section>`
const EXPECTED = `> @u#tag@u_e_x{=m=}word…/i/{=m=}[l](u)
> [s]{#i}#tag[^1][https://a.b](https://a.b)\\*{,s,}
> x@u@u*[^2]\\*[https://a.b](https://a.b)[https://a.b](https://a.b)
> [^3]{,s,}$\`m\`*b* …

[^1]: note

[^2]: note

[^3]: note
`

// Each line holds a star that opens nothing in the tree, and only the first one opens in the bare text.
const inlines = (): Inline[] => [
  { type: 'text', value: '*' }, { type: 'subscript', children: [{ type: 'text', value: 's' }] },
  { type: 'text', value: ' .*[' }, { type: 'emphasis', children: [{ type: 'text', value: 'i' }] },
]
const written = (block: Block): { source: string, losses: unknown[] } => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [block] }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return { source, losses: diagnostics.map(({ code, path }) => [code, path]) }
}

// C2-W-088: a loss that no spelling avoids is no reason to leave an opener of a reported kind bare.
describe('the openers of a reported kind beside a lost caption or field', () => {
  it.each([
    ['with the empty caption', `<figure>${QUOTE}<figcaption></figcaption></figure>${NOTES}`,
      [['structure-unspellable', '/children/0/caption']]],
    ['without the caption', `${QUOTE}${NOTES}`, []],
  ])('escapes each star of the quote %s', (_name, html, losses) => {
    const { source, diagnostics } = importDocument(html, { from: 'html' })
    expect(source).toBe(EXPECTED)
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual(losses)
    expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
  })

  it.each<[string, CaptionNode['children']]>([
    ['no block', []], ['an empty paragraph', [{ type: 'paragraph', children: [] }]],
    ['an empty text', [{ type: 'paragraph', children: [{ type: 'text', value: '' }] }]],
  ])('escapes them beside a caption with %s', (_name, children) => {
    expect(written({ type: 'block_quote', caption: { type: 'caption', children }, children: [{ type: 'paragraph', children: inlines() }] }))
      .toEqual({ source: '> \\*{,s,} .\\*[/i/\n', losses: [['structure-unspellable', '/children/0/caption']] })
  })

  it('escapes them beside the lost spacing of a list', () => {
    expect(written({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'loose',
      children: [{ type: 'list_item', children: [{ type: 'paragraph', children: inlines() }] }] }))
      .toEqual({ source: '- \\*{,s,} .\\*[/i/\n', losses: [['field-unspellable', '/children/0/spacing']] })
  })

  it('reports nothing of the slots of an extension, whose fallback is written', () => {
    const quote = { type: 'block_quote', caption: { type: 'caption', children: [] }, children: [{ type: 'paragraph', children: inlines() }] }
    const document = { type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }],
      children: [{ type: 'block_extension', name: 'x.y', version: '1', children: [quote],
        fallback: [{ type: 'paragraph', children: [{ type: 'text', value: 'f' }] }] }] } as unknown as DocumentNode
    expect(writeWithDiagnostics(document).diagnostics.map(({ path }) => path))
      .not.toContain('/children/0/children/0/caption')
  })
})
