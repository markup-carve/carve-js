import { describe, expect, it } from 'vitest'
import type { BlockExtensionNode, DocumentNode, Inline } from '../src/ast.ts'
import type { RenderFunction } from '../src/extensions/types.ts'
import { withSnippetLimits } from '../src/harness-limits.ts'
import { parse, renderWithDiagnostics } from '../src/index.ts'

const name = 'test.wrapper'
const block: BlockExtensionNode = { type: 'block_extension', name, version: '1', children: [], fallback: [] }
const extensions = [{ name, version: '1', required: false, slots: [] }]

function nested(): DocumentNode {
  const doc: DocumentNode = { type: 'document', astVersion: '3.0', children: [], extensions }
  const use = (i: number): Inline => ({ type: 'snippet_use', name: `s${i}`, mode: 'inline' })
  for (let i = 0; i < 16; i++) {
    let node: Inline = i === 15 ? { type: 'text', value: 'X' } : use(i + 1)
    for (let j = 0; j < 32; j++) {
      node = { type: 'inline_extension', name, version: '1', children: [node], fallback: [{ type: 'text', value: 'F' }] }
    }
    doc.children.push({ type: 'snippet_definition', name: `s${i}`, children: [node] })
  }
  doc.children.push({ type: 'paragraph', children: [use(0)] })
  return doc
}

function reference(render: RenderFunction) {
  const doc = parse('{#h}\n= Title\n\n</#h>\n')
  doc.extensions = extensions
  const p = doc.children[1]
  if (p?.type !== 'paragraph') throw new Error('expected a paragraph')
  p.children.unshift({ type: 'inline_extension', name, version: '1', fallback: [{ type: 'text', value: 'F' }],
    children: [{ type: 'xref', key: 'h', namespace: 'heading' }] })
  return withSnippetLimits({ derivedTextBytes: 5 }, () => renderWithDiagnostics(doc, { renderers: { [name]: { version: '1', render } } }))
}

describe('renderer content in expanded snippets (carve#8359)', () => {
  it('resumes quotes around the 256 copies whose calls may nest (C2-X-092)', () => {
    const out = renderWithDiagnostics(nested(), { renderers: { [name]: { version: '1',
      render: (node, host) => node.type === 'inline_extension'
        ? host.blocks([{ type: 'block_quote', children: [{ type: 'paragraph', children: node.children }] }])
        : host.blocks(node.children),
    } } })
    expect(out.html).toBe(`<p>${'<blockquote><p>'.repeat(256)}F${'</p></blockquote>'.repeat(256)}</p>`)
    expect(out.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
  })

  it.each([[255, 'stop', []], [450, '', ['extension-renderer-failed']]])('resumes block content of a renderer that finishes at depth %i', (depth, html, codes) => {
    const doc: DocumentNode = { type: 'document', astVersion: '3.0', extensions, children: [block] }
    const out = renderWithDiagnostics(doc, { renderers: { [name]: { version: '1', render: (node, host) =>
      host.blockDepth === depth ? { type: 'text', value: 'stop' } : host.blocks([node], host.blockDepth + 1) } } })
    expect(out.html.trimStart()).toBe(html)
    if (html !== '') expect(out.html).toHaveLength(depth * (depth + 1) + html.length)
    expect(out.diagnostics.map(({ code }) => code)).toEqual(codes)
  })

  it('allows the inner fence to render without its caption at the same depth', () => {
    const out = renderWithDiagnostics('```demo\nx\n```\n^ Example #: outer\n', {
      extensions: [{ name, version: '1', matcher: { form: 'fence', name: 'demo' }, props: {}, slots: {},
        transform: (claim) => claim.form === 'fence' ? { ...block, fallback: [claim.node] } : null }],
      renderers: { [name]: { version: '1', render: (node, host) =>
        host.captioned ? host.blocks([node], host.blockDepth) : { type: 'text', value: 'ok' } } },
    })
    expect(out.html).toBe('<figure>\n    ok\n  <figcaption>Example 1: outer</figcaption>\n</figure>')
    expect(out.diagnostics).toEqual([])
  })

  it('restores the derived budget when a renderer discards a reference', () => {
    const broken: Inline = { type: 'code', value: '' }
    Reflect.deleteProperty(broken, 'value')
    const out = reference((node, host) => host.inlines([...node.children, broken]))
    expect(out.html).toContain('<p>F<a href="#h">Title</a></p>')
    expect(out.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
  })

  it('reports dropped heading attributes before a denied destination in the heading', () => {
    const out = reference((_, host) => host.blocks([{ type: 'heading', level: 2, attrs: { keyValues: [['data-carve-snippet', 'x']] },
      children: [{ type: 'link', href: 'javascript:x', children: [{ type: 'text', value: 'A' }] }] }]))
    expect(out.diagnostics.map(({ code }) => code)).toEqual(['carrier-attribute-dropped', 'destination-denied'])
  })

  it('rejects missing code text before escaping', () => {
    const code: Inline = { type: 'code', value: '' }
    Reflect.deleteProperty(code, 'value')
    const out = reference((_, host) => host.inlines([code]))
    expect(out.html).toContain('<p>F<a href="#h">Title</a></p>')
    expect(out.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
  })
})
