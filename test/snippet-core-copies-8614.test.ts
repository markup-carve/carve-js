// C2-N-091, C2-X-022: a snippet copy in the fallback of a claimed extension reads like the text written there (carve#8614).
import { describe, expect, it } from 'vitest'
import { type ExtensionBundle, glossary, index, mermaid } from '../public/extensions.ts'
import { type DocumentNode, renderWithDiagnostics } from '../src/index.ts'

const BUNDLES: readonly ExtensionBundle[] = [glossary(), mermaid(), index()]
const OPTIONS = {
  extensions: BUNDLES.flatMap((entry) => entry.extensions),
  renderers: Object.assign({}, ...BUNDLES.map((entry) => entry.renderers)) as ExtensionBundle['renderers'],
}
const FENCE = '```mermaid\ngraph\n```\n^ Cap '

function caption(source: string): string | undefined {
  return /<figcaption>.*<\/figcaption>/u.exec(renderWithDiagnostics(source, OPTIONS).html)?.[0]
}

describe('a snippet copy in a caption of a claimed fence', () => {
  it.each([
    [':term[:b[text]{:fr}]', '<span class="ext-term"><span class="ext-b" lang="fr">text</span></span>'],
    [':term[]', '<span class="ext-term"></span>'],
    [':term[]{.k :fr}', '<span class="ext-term k" lang="fr"></span>'],
    [':b[:term[]]', '<span class="ext-b"><span class="ext-term"></span></span>'],
  ])('keeps %s', (content, html) => {
    expect(caption(`{$s}: ${content}\n\n${FENCE}{{ $s }}\n`)).toBe(`<figcaption>Cap ${html}</figcaption>`)
    expect(caption(`${FENCE}${content}\n`)).toBe(`<figcaption>Cap ${html}</figcaption>`)
  })

  it('keeps the term of an index marker (carve#8661)', () => {
    expect(caption(`{$s}: a :index[b]\n\n${FENCE}{{ $s }}\n`)).toBe('<figcaption>Cap a <span class="ext-index">b</span></figcaption>')
  })
})

it('keeps the attributes of a captioned block extension without its id', () => {
  const document: DocumentNode = {
    type: 'document', astVersion: '3.0', extensions: [{ name: 'x.f', version: '1', required: false, slots: [] }],
    children: [
      { type: 'snippet_definition', name: 's', children: [{ type: 'image', src: 'i.png', alt: 'a', longDescription: [{
        type: 'block_extension', name: 'x.f', version: '1', attrs: { id: 'i', classes: ['k'] }, lang: 'de', dir: 'rtl', children: [],
        source: { form: 'fence', name: 'f', body: 'g\n' },
        fallback: [{ type: 'code_block', value: 'g\n',
          caption: { type: 'caption', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'C' }] }] } }],
      }] }] },
      { type: 'block_extension', name: 'x.f', version: '1', children: [],
        fallback: [{ type: 'paragraph', children: [{ type: 'snippet_use', name: 's', mode: 'inline' }] }] },
    ],
  }
  expect(renderWithDiagnostics(document).html).toContain('<figure class="k" lang="de" dir="rtl">')
})
