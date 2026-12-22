import { expect, it } from 'vitest'
import { parseTree, renderTree, resolveTree } from '../src/api.ts'
import { colorSwatch, details, imgFence, mermaid, spoiler } from '../public/extensions.ts'
import { lint, parse, parseWithLayout, render, renderDiff, renderView, renderWithDiagnostics } from '../src/index.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'

it('resolves a fallback inside an HTML diff fragment', () => {
  const options = colorSwatch()
  const paragraph = (word: string) => parse(':color[[x][r]]\n\n[r]: /url\n\n' + word, { extensions: options.extensions })
  for (const profile of ['full', 'article'] as const) {
    expect(renderDiff(paragraph('old'), paragraph('new'), { ...options, profile })).toContain('<a href="/url">x</a>')
  }
})

it('keeps the active caption of a claimed fence', () => {
  const source = '```mermaid\nx\n```\n^ see [here][r]\n\n[r]: /url'
  expect(render(source, mermaid())).toContain('<figcaption>see <a href="/url">here</a></figcaption>')
})

it('keeps the include in a fallback connected to its parse facts', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: [], fallback: claim.node.children,
    },
  }
  const caption = ':::box\n{{ a @code }}\n^ [here][r]\n:::\n\n[r]: /url'
  expect(render(caption, { extensions: [box], includes: () => ({ id: 'a', text: 'expanded' }) }))
    .toContain('expanded')
  const source = ':::box\n[x][r]\n\n{{ a }}\n:::\n\n[r]: /url'
  expect(render(source, { extensions: [box], includes: () => ({ id: 'a', text: 'expanded' }) }))
    .toBe('<p><a href="/url">x</a></p>\n<p>expanded</p>')
})

it('uses the claimed panel range when a transform only copies the caption', () => {
  const fence: ExtensionDefinition = {
    name: 'test.panel', version: '1', props: {}, slots: {}, matcher: { form: 'fence', name: 'panel' },
    transform: claim => claim.form !== 'fence' || claim.node.caption === undefined ? null : {
      type: 'block_extension', name: 'test.panel', version: '1', children: [],
      fallback: [{ type: 'code_block', value: claim.value, caption: claim.node.caption }],
    },
  }
  const source = ':::figure\n```panel\nx\n```\n^ #\n:::'
  expect(lint(source, { extensions: [fence] })).toMatchObject([
    { code: 'figure-group-panel-number', range: { startOffset: 10, endOffset: source.length - 4 } },
  ])
})

it('separates shared references after expansion', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const options = { extensions: [box], includes: () => ({ id: 'a', text: '[x][r]\n\n[r]: /inner' }) }
  const parsed = parseTree(':::box\n{{ a }}\n:::', options)
  const resolved = resolveTree(parsed, { ...options, renderers: {
    'test.box': { version: '1', render: (node, host) => host.blocks(node.children) },
  } })
  expect(resolved.document.children[0]).toMatchObject({
    children: [{ children: [{ children: [{ type: 'link', href: '/inner' }] }, { type: 'link_reference_definition' }] }],
  })
  const caption = ':::box\n{{ a @code }}\n^ [here][r]\n:::\n\n[r]: /url'
  expect(render(caption, options)).toContain('<figcaption><a href="/url">here</a></figcaption>')
})

it('counts both the reported empty image fence and a claimed SVG panel', () => {
  const options = { extensions: imgFence().extensions }
  for (const body of ['', '<svg/>\n']) {
    const source = ':::figure\n```img\n' + body + '```\n^ #\n:::'
    expect(parse(source, options).children).toMatchObject([{ children: [{ type: 'block_extension' }] }])
    expect(lint(source, options)).toMatchObject([
      { code: 'figure-group-panel-number', range: { startOffset: 10, endOffset: source.length - 4 } },
    ])
  }
})

it('isolates a fallback from the active reference of a different claim', () => {
  const paragraph = parse('[Shared][r]', { positions: false }).children[0]
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  const shared = paragraph.children
  const foo: ExtensionDefinition = {
    name: 'test.foo', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'foo' },
    transform: claim => {
      if (claim.form !== 'inline') return null
      const first = claim.children[0]?.type === 'text' && claim.children[0].value === '1'
      return { type: 'inline_extension', name: 'test.foo', version: '1',
        children: first ? shared : claim.children, fallback: first ? claim.children : shared }
    },
  }
  const view = renderView(':foo[1] :foo[2]\n\n[r]: /url', { extensions: [foo], renderers: {
    'test.foo': { version: '1', render: (node, host) => host.inlines(node.children) },
  } })
  expect(view.children[0]).toMatchObject({ children: [
    { children: [{ href: '/url' }] }, { type: 'text' }, { fallback: [{ key: 'r' }] },
  ] })
})

it('preserves the include scope and the roundtrip carrier of a shared snippet', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const source = '[r]: /outer\n\n{{ a }}\n\n:::box\nHi {{ $s }}\n:::'
  const includes = () => ({ text: '[r]: /inner\n\n{$s}: [x][r]\n', id: 'a' })
  const html = render(source, { extensions: [box], includes, roundtrip: true })
  expect(html).toContain('href="/inner"')
  expect(html).toContain('data-carve-snippet="1:inline:$s"')
  const denied = '{$s}: See [x][r]\n\n:::box\nHi {{ $s }}\n:::\n\n[r]: javascript:x'
  const diagnostics = renderWithDiagnostics(denied, { extensions: [box] }).diagnostics
  expect(diagnostics.find(entry => entry.code === 'destination-denied')?.path).toBe('/children/0/children/1/href')
  const after = '{$s}: See *this* text\n\n:::box\nHi {{ $s }} and [x][r]\n:::\n\n[r]: javascript:x'
  const result = renderWithDiagnostics(after, { extensions: [box] })
  expect(result.diagnostics.find(entry => entry.code === 'destination-denied')?.path).toBe('/children/1/fallback/0/children/3/href')
})

it('walks deeply expanded snippets in block and inline claims without recursion', () => {
  const definitions = Array.from({ length: 16 }, (_, i) => {
    const inner = i === 15 ? 'X' : '{{ $s' + (i + 1) + ' }}'
    return '{$s' + i + '}: ' + '['.repeat(200) + inner + ']{.x}'.repeat(200)
  }).join('\n')
  expect(render(definitions + '\n\n:::details\nSee {{ $s0 }}\n:::', details())).toContain('>X</span>')
  expect(render(definitions + '\n\n:spoiler[{{ $s0 }}]', spoiler())).toContain('>X</span>')
})

it('restores destinations held by a later resolution of the same tree', () => {
  const options = colorSwatch()
  const parsed = parseTree(':color[[x][r]]\n\n[r]: /url', { extensions: options.extensions })
  const rendered = resolveTree(parsed, options)
  const fallback = resolveTree(parsed)
  for (const view of [fallback, rendered, fallback]) expect(renderTree(view)).toContain('<a href="/url">x</a>')
})

it('preserves the source layout and markup line on the fallback path', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const source = ':::box\n{#i}\n```\nz\n```\n^ [x][r]\n:::\n\n[r]: /url'
  const { layout } = parseWithLayout(source, { extensions: [box] })
  expect(layout.nodes.map(entry => entry.path)).toContain('/children/0/fallback/0/caption/children/0/children/0')
  expect(render(source, { extensions: [box], sourceLines: true })).toContain('<pre data-source-line="3">')
})

it('resolves the title separately from the caption in a claimed fence fallback', () => {
  const doc = parse('```mermaid\nx\n```\n^ cap\n\n[r]: /url', { extensions: mermaid().extensions, positions: false })
  const claim = doc.children[0]
  const fence = claim?.type === 'block_extension' ? claim.fallback[0] : undefined
  if (fence?.type !== 'code_block') throw new Error('Expected a claimed fence')
  fence.title = [{ type: 'link', key: 'r', namespace: 'link', refForm: 'full', href: '/stale',
    children: [{ type: 'text', value: 'x' }] }]
  expect(renderView(doc).children[0]).toMatchObject({ fallback: [{ title: [{ href: '/url' }] }] })
})

it('keeps active destinations on a staged view after resolving the same parse without a renderer', () => {
  const options = details()
  const parsed = parseTree(':::details\n[x][r]\n:::\n\n[r]: /url', { extensions: options.extensions })
  const rendered = resolveTree(parsed, options)
  const fallback = resolveTree(parsed)
  for (const view of [rendered, fallback, rendered]) expect(renderTree(view)).toContain('<a href="/url">x</a>')
})

it('retains the parent scope and parse locations of a shared included file', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const source = '[r]: /main\n\n{{ a }}\n\nHi {{ $s }}'
  expect(render(source, { extensions: [box], includes: ({ path }) => ({
    id: path, text: path === 'a' ? '[r]: /middle\n\n:::box\n{{ b }}\n:::' : '{$s}: [x][r]',
  }) })).toContain('<a href="/middle">x</a>')
  const missing = ':::box\n{{ a @code }}\n^ [bad][r]\n:::'
  expect(renderWithDiagnostics(missing, { extensions: [box] }).diagnostics).toContainEqual(expect.objectContaining({
    code: 'include-no-resolver', path: '/children/0/children/0', range: { startOffset: 7, endOffset: 31 },
  }))
})

it('leaves already resolved references outside the staged renderer untouched', () => {
  const options = colorSwatch()
  const doc = resolveTree(parseTree('[x][r] :color[[x][r]]\n\n[r]: /url', { extensions: options.extensions }), options)
  const paragraph = doc.document.children[0]
  if (paragraph?.type !== 'paragraph') throw new Error('Expected a paragraph')
  Object.freeze(paragraph.children[0])
  expect(renderTree(doc)).toBe('<p><a href="/url">x</a> <a href="/url">x</a></p>')
})

it('renders through an immutable fallback without exposing its destination', () => {
  const options = colorSwatch()
  const doc = resolveTree(parseTree(':color[[x][r]]\n\n[r]: /url', { extensions: options.extensions }), options)
  const paragraph = doc.document.children[0]
  const claim = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined
  if (claim?.type !== 'inline_extension') throw new Error('Expected an inline extension')
  const link = Object.freeze(claim.fallback?.[0])
  expect(renderTree(doc)).toContain('<a href="/url">x</a>')
  expect(link).not.toHaveProperty('href')
})

it('separates a reused slot record by include without writing to the original', () => {
  const slots = Object.freeze({ body: parse('[x][r]', { positions: false }).children })
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: { body: { kind: 'block' } }, matcher: { form: 'div', name: 'box' },
    transform: () => ({ type: 'block_extension', name: 'test.box', version: '1', children: [], slots, fallback: [] }),
  }
  expect(render('{{ a }}\n\n{{ b }}', {
    extensions: [box], includes: ({ path }) => ({ id: path, text: ':::box\n:::\n\n[r]: /' + path }),
    renderers: { 'test.box': { version: '1', render: (node, host) => host.blocks(node.slots?.['body'] ?? []) } },
  })).toBe('<p><a href="/a">x</a></p>\n<p><a href="/b">x</a></p>')
})

it('shares an included footnote definition between its snippet and its body', () => {
  const box: ExtensionDefinition = {
    name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
    transform: claim => claim.form !== 'div' ? null : {
      type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: claim.body,
    },
  }
  const text = '[r]: /a\n\n{$s}: link[^n]\n\nhi[^n]\n\n[^n]: [note][r]'
  const result = render(':::box\n{{ b }}\n:::\n\nHi {{ $s }}', { extensions: [box], includes: () => ({ id: 'b', text }) })
  expect(result).toContain('<a href="/a">note</a>')
  expect(result).toContain('id="fnref1-2"')
})
