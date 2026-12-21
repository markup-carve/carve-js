import { expect, it } from 'vitest'
import { parseTree, resolveTree } from '../src/api.ts'
import { colorSwatch, imgFence, mermaid } from '../public/extensions.ts'
import { lint, parse, render, renderDiff } from '../src/index.ts'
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
