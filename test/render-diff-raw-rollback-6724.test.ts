// C2-H-219, C2-H-222: raw HTML that a failed renderer wrote and that is put back keeps no empty marker in an HTML diff
// (carve-js#6724).
import { describe, expect, it } from 'vitest'
import { type Block, type DocumentNode, type Inline, parse, renderDiff, type RenderOptions } from '../src/index.ts'

type Renderers = NonNullable<RenderOptions['renderers']>

const EXTENSIONS = ['org.example.fails', 'org.example.empty'].map((name) => ({ name, version: '1', required: false, slots: [] }))

/** `source` with each block of its include in an extension block of its own. */
function read(source: string, names: readonly string[]): DocumentNode {
  const document = parse(source, { includes: { resolver: ({ path }) =>
    ({ text: names.map(() => '```=html\n<b>x</b>\n```\n').join('\n'), id: path }) } })
  document.extensions = EXTENSIONS
  for (const node of document.children) {
    if (node.type !== 'include') continue
    node.children = (node.children as Block[]).map((child, at) =>
      ({ type: 'block_extension', name: names[at]!, version: '1', children: [child], fallback: [] }))
  }
  return document
}

/** A paragraph that throws where it is written, behind the raw HTML. */
function broken(): Block {
  const code: Inline = { type: 'code', value: '' }
  Reflect.deleteProperty(code, 'value')
  return { type: 'paragraph', children: [code] }
}

const renderers: Renderers = {
  'org.example.fails': { version: '1', render: (node, host) => host.blocks([...node.children as Block[], broken()], host.blockDepth) },
  'org.example.empty': { version: '1', render: () => ({ type: 'text', value: '' }) },
}

const added = (names: readonly string[]): string =>
  renderDiff(parse('= A\n'), read('= A\n\n{{ x }}\n', names), { rawHtml: true, renderers })

describe('an added include whose renderers write nothing', () => {
  it.each([
    [['org.example.fails', 'org.example.empty']],
    [['org.example.empty', 'org.example.fails']],
    [['org.example.empty']],
  ])('gets no marker with %j', (names) => {
    expect(added(names)).toBe('<section id="A">\n  <h1>A</h1>\n</section>')
  })
})
