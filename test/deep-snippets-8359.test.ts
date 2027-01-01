import { describe, expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import { element } from '../public/extensions.ts'
import { parse, render, renderView, renderWithDiagnostics, renderWithDocumentTransforms } from '../src/index.ts'

function definitions(count: number, width: number, alternating = false): string {
  return Array.from({ length: count }, (_, i) => {
    const inner = i === count - 1 ? 'X' : `{{ $s${i + 1} }}`
    const [open, close] = alternating && i % 2 === 1 ? ['{*', '*}'] : ['[', ']{.x}']
    return `{$s${i}}: ${open.repeat(width)}${inner}${close.repeat(width)}`
  }).join('\n')
}

const spans = (text: string, depth: number): string => '<span class="x">'.repeat(depth) + text + '</span>'.repeat(depth)

describe('deep snippet copies (carve#8359)', () => {
  it('renders every admitted level, including the innermost text, from source and an authored tree', () => {
    const input = definitions(16, 150) + '\n\nSee {{ $s0 }}'
    const expected = `<p>See ${spans('X', 2400)}</p>`
    expect(renderWithDiagnostics(input)).toMatchObject({ html: expected, diagnostics: [] })
    expect(render(parse(input))).toBe(expected)
    expect(render(input, { profile: 'article' })).toBe(expected)
    expect(render(input, { profile: 'comment' })).toBe('<p>See X</p>')
  })

  it('resumes siblings after refusing the seventeenth definition, including a use of the same name', () => {
    const input = definitions(17, 200) + '\n\nSee {{ $s0 }} and {{ $s16 }}'
    const result = renderWithDiagnostics(input)
    expect(result.html).toBe(`<p>See ${spans('{{ $s16 }}', 3200)} and ${spans('X', 200)}</p>`)
    expect(result.diagnostics.map(({ code }) => code)).toEqual(['snippet-depth'])
  })

  it('mirrors a deep code include caption without charging its fallback twice', () => {
    const input = definitions(16, 150) + '\n\n{{ file.js @code:js }}\n^ Listing #: {{ $s0 }} and {{ $s15 }}'
    const result = renderWithDiagnostics(input, { includes: () => ({ id: 'file.js', text: 'x\n' }) })
    expect(result.html).toContain(`<figcaption>Listing 1: ${spans('X', 2400)} and ${spans('X', 150)}</figcaption>`)
    expect(result.diagnostics).toEqual([])
  })

  it('searches task descendants when the expanded item contains no label text', () => {
    const input = definitions(16, 200).replace('X', ':sample:') + '\n\n- [x] {{ $s0 }}'
    const result = renderWithDiagnostics(input)
    expect(result.html).toContain(`aria-label="Task"> ${spans(':sample:', 3200)}`)
    expect(result.diagnostics).toEqual([])
  })

  it('lets a transform replace a deep copy and checks IDs against the expanded input', () => {
    const input = definitions(16, 200) + '\n\nSee {{ $s0 }}'
    const result = renderWithDocumentTransforms(input, [{ name: 'shorten', transform: (view) => {
      const paragraph = view.children.at(-1)
      if (paragraph?.type === 'paragraph' && paragraph.children[1]?.type === 'span') {
        paragraph.children = [{ type: 'text', value: 'short' }]
      }
      return view
    } }])
    expect(result.html).toBe('<p>short</p>')
    expect(result.diagnostics).toEqual([])
  })

  it('copies each occurrence independently between transforms', () => {
    const result = renderWithDocumentTransforms('{$x}: Hello\n\n{{ $x }}', [
      { name: 'repeat', transform: (view) => {
        const last = view.children.at(-1)
        if (last?.type === 'paragraph') view.children.push(last)
        return view
      } },
      { name: 'edit', transform: (view) => {
        const last = view.children.at(-1)
        const text = last?.type === 'paragraph' ? last.children[0] : undefined
        if (text?.type === 'text') text.value = 'World'
        return view
      } },
    ])
    expect(result.html).toBe('<p>Hello</p>\n<p>World</p>')
    expect(result.diagnostics).toEqual([])
  })

  it('numbers claimed fence captions after their active slots during snippet resolution', () => {
    const input = '```demo\nx\n```\n^ Example #: outer\n\n{$s}: snippet\n'
    const out = render(input, {
      extensions: [{ name: 'test.demo', version: '1', matcher: { form: 'fence', name: 'demo' }, props: {},
        slots: { note: { kind: 'block' } }, transform: (claim) => claim.form !== 'fence' ? null : {
          type: 'block_extension', name: 'test.demo', version: '1', children: [], fallback: [claim.node],
          slots: { note: parse('| abc |\n^ Example #: inner\n', { positions: false }).children },
        } }],
      renderers: { 'test.demo': { version: '1', render: (node, host) => host.blocks(node.slots?.['note'] ?? []) } },
    })
    expect(out).toContain('<caption>Example 1: inner</caption>')
    expect(out).toContain('<figcaption>Example 2: outer</figcaption>')
  })

  it('resumes registered inline renderers around deep extension content', () => {
    const name = 'test.wrapper'
    const doc: DocumentNode = { type: 'document', astVersion: '3.0', children: [],
      extensions: [{ name, version: '1', required: false, slots: [] }] }
    const use = (i: number): Inline => ({ type: 'snippet_use', name: `s${i}`, mode: 'inline' })
    for (let i = 0; i < 16; i++) {
      let node: Inline = i === 15 ? { type: 'text', value: 'X' } : use(i + 1)
      for (let j = 0; j < 32; j++) {
        node = { type: 'inline_extension', name, version: '1', children: [node], fallback: [{ type: 'text', value: 'F' }] }
      }
      doc.children.push({ type: 'snippet_definition', name: `s${i}`, children: [node] })
    }
    doc.children.push({ type: 'paragraph', children: [use(0)] })
    const result = renderWithDiagnostics(doc, { renderers: { [name]: { version: '1',
      render: (node, host) => element('span', [], [element('span', [], [host.inlines(node.children)])]),
    } } })
    // C2-X-092: 256 of the 512 calls nest, and the next node writes its fallback.
    expect(result.html).toBe(`<p>${'<span>'.repeat(512)}F${'</span>'.repeat(512)}</p>`)
    expect(result.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
    const blocks = renderWithDiagnostics(doc, { renderers: { [name]: { version: '1',
      render: (node, host) => node.type === 'inline_extension'
        ? host.blocks([{ type: 'paragraph', children: node.children }]) : host.blocks(node.children),
    } } })
    expect(blocks.html).toBe(`${'<p>'.repeat(257)}F${'</p>'.repeat(257)}`)
    expect(blocks.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
  })

  it('allows a block renderer to finish the same node at a different indentation depth', () => {
    const name = 'test.indent'
    const doc: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name, version: '1', required: false, slots: [] }],
      children: [{ type: 'block_extension', name, version: '1', children: [], fallback: [] }] }
    const result = renderWithDiagnostics(doc, { renderers: { [name]: { version: '1', render: (node, host) =>
      host.blockDepth === 0 ? host.blocks([node], 1) : { type: 'text', value: 'nested' } } } })
    expect(result.html).toBe('  nested')
    expect(result.diagnostics).toEqual([])
  })

  it('locates a degraded copy in the transformed view', () => {
    const input = definitions(1, 200) + '\n\nSee {{ $s0 }}'
    const result = renderWithDocumentTransforms(input, [{ name: 'identity', transform: (view) => view }], { profile: 'comment' })
    expect(result.diagnostics.map(({ path }) => path)).toContain('/children/1/children/1')
  })

  it('handles recursive and malformed renderer content as a failed renderer', () => {
    const name = 'test.loop'
    const doc: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name, version: '1', required: false, slots: [] }],
      children: [{ type: 'paragraph', children: [{ type: 'inline_extension', name, version: '1',
        children: [], fallback: [{ type: 'text', value: 'fallback' }] }] }] }
    const invalid: Inline = { type: 'span', children: [] }
    Reflect.deleteProperty(invalid, 'children')
    for (const recursive of [true, false]) {
      let calls = 0
      const result = renderWithDiagnostics(doc, { renderers: { [name]: { version: '1', render: (node, host) => {
        if (++calls > 5000) throw new Error('test guard')
        return host.inlines([recursive ? { ...node } : invalid])
      } } } })
      expect(result.html).toBe('<p>fallback</p>')
      expect(result.diagnostics.map(({ code }) => code)).toEqual(['extension-renderer-failed'])
      expect(calls).toBeLessThan(5000)
    }
  })

  it('walks titles and description terms again during definition lookup', () => {
    const input = definitions(16, 200) + '\n\n::: note "See {{ $s0 }}"\nbody\n:::\n\n:: {{ $s0 }}\n: value'
    const result = renderWithDiagnostics(input)
    expect(result.html.split(spans('X', 3200))).toHaveLength(3)
    expect(result.diagnostics).toEqual([])
  })

  it('reads the text of alternating copies in a heading and renders them inside an included caption', () => {
    const defs = definitions(16, 150, true)
    const input = defs + '\n\n= See {{ $s0 }}\n\n{{ table.crv }}\n'
    const options = { includes: { resolver: () => ({ id: 'table.crv', text: '| a |\n^ Example #: {{ $s0 }}\n' }) } }
    let body = 'X'
    for (let i = 0; i < 8; i++) body = spans('<strong>'.repeat(150) + body + '</strong>'.repeat(150), 150)
    const result = renderWithDiagnostics(input, options)
    expect(result.diagnostics).toEqual([])
    expect(result.html).toContain(`<h1>See ${body}</h1>`)
    expect(result.html).toContain(`<caption>Example 1: ${body}</caption>`)
    expect(renderView(input, options).children[16]).toMatchObject({ type: 'heading', generatedId: 'See-X' })
  })
})
