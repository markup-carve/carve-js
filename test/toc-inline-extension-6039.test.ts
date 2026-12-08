import { describe, expect, it } from 'vitest'
import { type DocumentNode, type HeadingNode, parse, renderWithDiagnostics } from '../public/index.ts'
import { tableOfContents, tocPlacement, tocRenderers } from '../public/extensions.ts'

const codes = (result: { diagnostics: { code: string }[] }): string[] => result.diagnostics.map((entry) => entry.code)

describe('TOC transforms over headings with inline extensions (carve-js#6039)', () => {
  it('lists a heading holding an inline extension, as carve-rs does', () => {
    const result = renderWithDiagnostics('# The :index[t] h\n', { extensions: [tableOfContents().extensions[0]!], renderers: tocRenderers })
    expect(result.html).toBe([
      '<nav class="toc" aria-label="Table of contents">',
      '  <ul>',
      '    <li><a href="#The-h">The <span class="ext-index">t</span> h</a></li>',
      '  </ul>',
      '</nav>',
      '<section id="The-h">',
      '  <h1>The <span class="ext-index">t</span> h</h1>',
      '</section>',
    ].join('\n'))
    expect(codes(result)).not.toContain('extension-transform-failed')
  })

  it.each(['index', 'cite', 'term', 'spoiler', 'unknown'])('keeps the :%s fallback in the entry, with and without the renderer', (name) => {
    const source = `# A :${name}[x *y*]{.c} b\n\n## Two :${name}[:${name}[deep]]\n`
    for (const renderers of [tocRenderers, undefined]) {
      const result = renderWithDiagnostics(source, { extensions: [tableOfContents().extensions[0]!], ...(renderers ? { renderers } : {}) })
      expect(codes(result)).not.toContain('extension-transform-failed')
      expect(result.html).toMatch(/<a href="#A-(x-y-)?b">/u)
      expect(result.html).toContain(`A <span class="ext-${name} c">x <strong>y</strong></span> b</a>`)
      expect(result.html).toContain(`<span class="ext-${name}"><span class="ext-${name}">deep</span></span></a>`)
    }
  })

  it('places a table whose headings, title and body hold inline extensions', () => {
    const source = '::: toc ":term[On] page"\nBody :index[b].\n:::\n\n# The :index[t] h\n'
    for (const renderers of [tocRenderers, undefined]) {
      const result = renderWithDiagnostics(source, { extensions: [tocPlacement().extensions[0]!], ...(renderers ? { renderers } : {}) })
      expect(codes(result)).not.toContain('extension-transform-failed')
      expect(result.html).toContain('<li><a href="#The-h">The <span class="ext-index">t</span> h</a></li>')
      expect(result.html).toContain('<span class="ext-term">On</span> page')
      expect(result.html).toContain('<p>Body <span class="ext-index">b</span>.</p>')
    }
  })

  it('writes a qualified inline extension in a heading as its fallback in the fallback list', () => {
    const tree = parse('# A :index[x] b\n') as DocumentNode
    const heading = tree.children[0] as HeadingNode
    tree.extensions = [{ name: 'acme.badge', required: false, version: '1', slots: [] }]
    heading.children[1] = { type: 'inline_extension', name: 'acme.badge', version: '1', children: [],
      fallback: [{ type: 'emphasis', children: [{ type: 'text', value: 'x' }] }] }
    const result = renderWithDiagnostics(tree, { extensions: [tableOfContents().extensions[0]!] })
    expect(codes(result)).not.toContain('extension-transform-failed')
    expect(result.html).toContain('<li><a href="#A-b">A <em>x</em> b</a></li>')
  })
})
