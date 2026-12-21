import { expect, it } from 'vitest'
import { colorSwatch, mermaid } from '../public/extensions.ts'
import { parse, render, renderDiff } from '../src/index.ts'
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
  const source = ':::box\n[x][r]\n\n{{ a }}\n:::\n\n[r]: /url'
  expect(render(source, { extensions: [box], includes: () => ({ id: 'a', text: 'expanded' }) }))
    .toBe('<p><a href="/url">x</a></p>\n<p>expanded</p>')
})
