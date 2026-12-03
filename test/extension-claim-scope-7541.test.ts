// carve#7541: a claimed node is written and read back with the terms and link keys its document defines.
import { describe, expect, it } from 'vitest'
import { type ExtensionDefinition, format, parse, renderWithDiagnostics, renderWithDocumentTransforms, tabsExtensions, writeWithDiagnostics } from '../src/index.ts'
import { citeExtension, wikiExtension } from '../src/extensions/wiki-cite.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'
import { mermaid } from '../src/extensions/standard/fenced-render.ts'
import { glossary, termExtension } from '../src/extensions/glossary.ts'

const leaf: ExtensionDefinition = {
  name: 'test.leaf', version: '1', matcher: { form: 'leaf', name: 'lf' }, props: {}, slots: {},
  transform: (claim) => claim.form === 'leaf' ? { type: 'block_extension', name: 'test.leaf', version: '1', children: [],
    fallback: [{ type: 'leaf_extension', name: claim.name, children: claim.children }] } : null,
}
const extensions = [termExtension, wikiExtension, citeExtension, detailsExtension, ...tabsExtensions, ...mermaid().extensions, leaf]

const DEFINITIONS = '*[API]: exp\n\n*[SQL]: lang\n\n[r]: https://x.org\n\n'

function refused(source: string): string[] {
  return renderWithDiagnostics(source, { extensions }).diagnostics.map((entry) => entry.code)
    .filter((code) => code === 'extension-transform-failed')
}

describe('carve#7541: a claim is made in the scope of its document', () => {
  it('C2-X-051: links a glossary term that is also an abbreviation', () => {
    const { extensions, renderers, transforms } = glossary()
    const source = '*[API]: exp\n\nSee :term[API].\n\n::: glossary\n:: API\n: An interface.\n:::\n'
    const { html, diagnostics } = renderWithDocumentTransforms(source, transforms ?? [], { extensions, renderers })
    expect(diagnostics).toEqual([])
    expect(html).toBe(`<p>See <a href="#gloss-API" class="term"><abbr title="exp">API</abbr></a>.</p>
<div class="glossary">
  <dl class="glossary">
    <dt id="gloss-API"><abbr title="exp">API</abbr></dt>
    <dd>An interface.</dd>
  </dl>
</div>`)
  })

  const contents = ['API', 'the API call', 'API and SQL', '*API* x', '[API](https://a.b)', '[r]', '[API][r]', '\\[r\\]', ':wiki[API] x']
  const forms: [string, (content: string) => string][] = [
    ['term', (content) => `See :term[${content}].\n`], ['wiki', (content) => `See :wiki[${content}].\n`],
    ['cite', (content) => `See :cite[${content}].\n`], ['leaf', (content) => `::lf[${content}]\n`],
    ['details', (content) => `::: details "The API"\n${content}\n:::\n`],
    ['details in a quote', (content) => `> ::: details\n> ${content}\n> :::\n`],
    ['details in a list', (content) => `- ::: details\n  ${content}\n  :::\n`],
    ['tabs', (content) => `:::: tabs\n::: tab "API"\n${content}\n:::\n::::\n`],
  ]
  it.each(forms)('C2-X-023, C2-X-026: claims each content in %s and writes it back without a loss', (_name, form) => {
    for (const content of contents) {
      const source = format(DEFINITIONS + form(content))
      expect(refused(source), source).toEqual([])
      const tree = parse(source, { extensions })
      for (const options of [undefined, { extensions }]) {
        const written = writeWithDiagnostics(tree, options)
        expect([written.source, written.diagnostics]).toEqual([source, []])
      }
    }
  })

  it('C2-X-023: a source form reads back in its block, not as a document', () => {
    for (const source of ['::: details\n*[Z]: no\n:::\n', '::: details\n[^n]: x\n:::\n', '[r]: https://x.org\n\n::: details\n*[Z]: \\[r\\]\n:::\n',
      '```mermaid\ngraph TD\n  A-->B\n```\n', '> ::: details\n> x\n> :::\n', '::::\n::: details\nx\n:::\n::::\n']) {
      const written = writeWithDiagnostics(parse(source, { extensions }))
      expect([written.source, written.diagnostics]).toEqual([format(source), []])
    }
  })

  it('C2-N-023, C2-N-054: claims an included node in the scope of the file around it', () => {
    const files = new Map([['a.crv', 'See :term[API] and :term[[r]].\n']])
    const includes = { resolver: ({ path }: { path: string }) => ({ id: path, text: files.get(path)! }) }
    const { diagnostics } = renderWithDiagnostics(`${DEFINITIONS}{{ a.crv }}\n`, { extensions, includes })
    expect(diagnostics.map((entry) => entry.code)).not.toContain('extension-transform-failed')
    expect(diagnostics.map((entry) => entry.code)).not.toContain('include-unresolved')
  })
})
