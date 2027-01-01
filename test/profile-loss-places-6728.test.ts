// C2-H-205 and C2-X-036: the places of the losses of a profile where nodes are shared, copied, moved or written by a second call.
import { describe, expect, it } from 'vitest'
import { details, spoiler } from '../public/extensions.ts'
import type { Block, DocumentNode, Inline, InlineExtensionNode } from '../src/ast.ts'
import { toMarkdown } from '../src/export/index.ts'
import { element, fragment, text } from '../src/extensions/output.ts'
import type { ExtensionRenderer } from '../src/extensions/types.ts'
import { parse, type RenderOptions, renderWithDiagnostics } from '../src/index.ts'

const DEGRADED = 'profile-construct-degraded'
const DENIED = 'destination-denied'
const FAILED = 'extension-renderer-failed /children/1/children/0'
const NOTE = '\n:spoiler[a^[n]]\n'

type Entries = readonly { code: string, path?: string }[]
const listed = (diagnostics: Entries): string[] => diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)
const losses = (source: string | DocumentNode, options: RenderOptions = {}): string[] =>
  listed(renderWithDiagnostics(source, { profile: 'article', ...options }).diagnostics)

const raw = (value = '<b>'): Inline => ({ type: 'raw_inline', format: 'html', value })
const denied = (): Inline => ({ type: 'image', src: 'javascript:x', alt: 'a' })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const documentOf = (...children: Block[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })
const described = (...longDescription: Block[]): Inline => ({ type: 'image', src: 'x.png', alt: '', longDescription })

function withRenderer(render: NonNullable<ExtensionRenderer['render']>): RenderOptions {
  return { extensions: details().extensions, renderers: { 'carve.details': { version: '1', render } } }
}

/** The options of `options` with a spoiler whose renderer fails, so that a note in it is lost. */
function withFailingSpoiler(options: RenderOptions = {}): RenderOptions {
  const failing: ExtensionRenderer = { version: '1', render: () => { throw new Error('no') } }
  return { extensions: [...options.extensions ?? [], ...spoiler().extensions], renderers: { ...options.renderers, 'carve.spoiler': failing } }
}

describe('a node object that stands at several places', () => {
  it('has one loss at each of them', () => {
    const image = denied()
    const found = losses(documentOf(paragraph(image, raw(), image)))
    expect(found.map((loss) => loss.split(' ')[0])).toEqual([DENIED, DEGRADED, DENIED])
    expect(found[0]).toBe(`${DENIED} /children/0/children/0/src`)
  })

  it('has one loss for each block around it', () => {
    const block = paragraph(denied(), raw())
    expect(losses(documentOf(block, paragraph(raw()), block)).map((loss) => loss.split(' ')[0]))
      .toEqual([DENIED, DEGRADED, DEGRADED, DENIED, DEGRADED])
  })

  it('counts once where a renderer returned one of the two', () => {
    const shared: Inline[] = [raw()]
    const inner: InlineExtensionNode = { type: 'inline_extension', name: 'x.in', version: '1', children: shared, fallback: shared }
    const outer: InlineExtensionNode = { type: 'inline_extension', name: 'x.out', version: '1', children: [inner, inner],
      fallback: [{ type: 'text', value: 'z' }] }
    const document: DocumentNode = { ...documentOf(paragraph(outer)),
      extensions: ['x.in', 'x.out'].map((name) => ({ name, version: '1', required: false, slots: [] })) }
    const renderers: RenderOptions['renderers'] = { 'x.out': { version: '1',
      render: (node, host) => host.inlines((node.children as Inline[]).slice(0, 1)) } }
    expect(losses(document, { renderers }).map((loss) => loss.split(' ')[0])).toEqual(['extension-fallback-rendered', DEGRADED])
  })
})

describe('the long description of an image', () => {
  it('stands behind the paragraph', () => {
    expect(losses(documentOf(paragraph(described(paragraph(denied())), raw())))).toEqual([
      `${DEGRADED} /children/0/children/1`, `${DENIED} /children/0/children/0/longDescription/0/children/0/src`,
    ])
  })

  it('stands behind the list for the text that opens an item, and in the item for a later block', () => {
    const list = (...children: Block[]): Block => ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', children }, { type: 'list_item', children: [paragraph(raw())] }] })
    const image = described(paragraph(denied()))
    const codes = (block: Block): string[] => losses(documentOf(block)).map((loss) => loss.split(' ')[0]!)
    expect(codes(list(paragraph(image)))).toEqual([DEGRADED, DENIED])
    expect(codes(list(paragraph({ type: 'text', value: 'a' }), paragraph(image)))).toEqual([DENIED, DEGRADED])
  })
})

describe('a directive for notes that is written as an ordinary one', () => {
  it('has its title first', () => {
    expect(losses('::: footnotes "T `<b>`{=html}"\n![x](javascript:y)\n:::\n' + NOTE, withFailingSpoiler())).toEqual([
      `${DEGRADED} /children/0/title/1`, `${DENIED} /children/0/children/0/children/0/src`, FAILED,
    ])
  })

  it('reports nothing for the content that only the discarded call returned', () => {
    const byDepth = withRenderer((node, host) => host.blockDepth === 0 ? host.blocks((node.slots?.['body'] ?? []) as Block[]) : text('other'))
    expect(losses(':::: footnotes\n::: details\n`<b>`{=html}\n:::\n::::\n' + NOTE, withFailingSpoiler(byDepth))).toEqual([FAILED])
  })
})

it('puts the title of a list table behind the rows where the profile made it a table', () => {
  const source = '::: list-table "T `<b>`{=html}"\n``` =html\n```\n\n- - a `<i>`{=html}\n  - b\n- - c\n  - d\n:::\n'
  expect(listed(toMarkdown(parse(source), { profile: 'article' }).diagnostics)).toEqual([
    `${DEGRADED} /children/0/children/0`,
    `${DEGRADED} /children/0/children/1/children/0/children/0/children/0/children/0/children/1`,
    'markdown-caption-flattened ', `${DEGRADED} /children/0/title/1`,
  ])
})

it('puts an empty list that a renderer returned before the element behind it', () => {
  const render = withRenderer((node, host) => fragment([
    host.blocks((node.slots?.['body'] ?? []) as Block[]), element('a', [['href', 'javascript:x']], [text('q')]),
  ]))
  expect(losses('::: details\n``` =html\n```\n:::\n', render)).toEqual([`${DEGRADED} /children/0/slots/body/0`, `${DENIED} /children/0`])
})

it('tells the clone of a node from an equal node that was returned itself', () => {
  const children = (block: Block | undefined): Inline[] => block?.type === 'paragraph' ? block.children : []
  const render = withRenderer((node, host) => {
    const body = (node.slots?.['body'] ?? []) as Block[]
    return fragment([host.inlines(children(body[0])), host.inlines(structuredClone(children(body[1])))])
  })
  expect(losses('::: details\n`<b>`{=html}\n\n`<b>`{=html}\n:::\n', render)).toEqual([
    `${DEGRADED} /children/0/slots/body/0/children/0`, `${DEGRADED} /children/0/slots/body/1/children/0`,
  ])
})

it('counts a node that the body and the fallback of nested extensions share once for each copy that is written', () => {
  const inner = (): Block => {
    const block = paragraph(raw())
    return { type: 'block_extension', name: 'x.in', version: '1', children: [block], fallback: [block] }
  }
  const nested = inner()
  const shared = nested.type === 'block_extension' ? nested.fallback : []
  const document: DocumentNode = {
    ...documentOf({ type: 'block_extension', name: 'x.out', version: '1', children: [nested], fallback: [{ type: 'div', children: shared }] }),
    extensions: ['x.in', 'x.out'].map((name) => ({ name, version: '1', required: false, slots: [] })),
  }
  const count = (render: NonNullable<ExtensionRenderer['render']>): number => {
    const own: ExtensionRenderer = { version: '1', render: (node, host) => host.blocks((node.fallback ?? []) as Block[]) }
    return losses(document, { renderers: { 'x.in': own, 'x.out': { version: '1', render } } }).length
  }
  expect(count((node, host) => host.blocks((node.fallback ?? []) as Block[]))).toBe(1)
  expect(count((node, host) => host.blocks(node.children as Block[]))).toBe(1)
  expect(count((node, host) => host.blocks([...node.children, ...node.fallback ?? []] as Block[]))).toBe(2)
})

describe('an inline extension object that stands twice', () => {
  const shared = (children: Inline[], fallback: Inline[]): DocumentNode => {
    const extension: Inline = { type: 'inline_extension', name: 'x.in', version: '1', children, fallback }
    return { ...documentOf(paragraph(extension, extension)), extensions: [{ name: 'x.in', version: '1', required: false, slots: [] }] }
  }
  const found = (document: DocumentNode, render: NonNullable<ExtensionRenderer['render']>): string[] =>
    losses(document, { renderers: { 'x.in': { version: '1', render } } })
  const loss = `${DEGRADED} /children/0/children/0/children/0`

  it('has one loss for each copy its renderer returns', () => {
    const list = [raw()]
    expect(found(shared(list, list), (node, host) => host.inlines(node.children as Inline[]))).toEqual([loss, loss])
  })

  it('has no loss from a call that returns something else', () => {
    let calls = 0
    const document = shared([raw()], [{ type: 'text', value: 'z' }])
    expect(found(document, (node, host) => calls++ === 0 ? host.inlines(node.children as Inline[]) : text('other'))).toEqual([loss])
  })
})

it('orders the long descriptions of an extension by what its renderer returned', () => {
  const extension: Inline = { type: 'inline_extension', name: 'x.in', version: '1',
    children: [described(paragraph(raw()))], fallback: [described(paragraph(raw()))] }
  const document: DocumentNode = { ...documentOf(paragraph(extension)), extensions: [{ name: 'x.in', version: '1', required: false, slots: [] }] }
  const render: NonNullable<ExtensionRenderer['render']> = (node, host) =>
    fragment([host.inlines(node.fallback as Inline[]), host.inlines(node.children as Inline[])])
  expect(losses(document, { renderers: { 'x.in': { version: '1', render } } })).toEqual(
    ['fallback', 'children'].map((slot) => `${DEGRADED} /children/0/children/0/${slot}/0/longDescription/0/children/0`))
})

it('finds the neighbor of an empty node in what its own renderer returned', () => {
  const both: Inline = { type: 'text', value: 's' }
  const extension = (name: string, children: Inline[]): Inline => ({ type: 'inline_extension', name, version: '1', children, fallback: [] })
  const document: DocumentNode = {
    ...documentOf(paragraph(extension('x.a', [{ type: 'text', value: 'q' }, both]),
      extension('x.b', [both, raw(''), { type: 'text', value: 'o' }]))),
    extensions: ['x.a', 'x.b'].map((name) => ({ name, version: '1', required: false, slots: [] })),
  }
  const last: ExtensionRenderer = { version: '1', render: (node, host) => host.inlines(node.children.slice(-1) as Inline[]) }
  expect(losses(document, { renderers: { 'x.a': last, 'x.b': last } })).toEqual([`${DEGRADED} /children/0/children/1/children/1`])
})

describe('a long description in a list item', () => {
  const items = (...contents: Block[][]): DocumentNode => documentOf({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
    children: contents.map((children) => ({ type: 'list_item', children })) } as Block)
  const codes = (document: DocumentNode): (string | undefined)[] => losses(document).map((loss) => loss.split(' ')[0])

  it('stands in the item behind a paragraph of a break alone', () => {
    const document = items([paragraph({ type: 'hard_break' }), paragraph(described(paragraph(raw())))], [paragraph(denied())])
    expect(codes(document)).toEqual([DEGRADED, DENIED])
  })

  it('stands behind the list for the opening paragraph alone, also where that paragraph stands twice', () => {
    const block = paragraph(described(paragraph(raw())))
    expect(codes(items([block, block], [paragraph(denied())]))).toEqual([DEGRADED, DENIED, DEGRADED])
  })
})

it('sorts the places of a node that stands often once', () => {
  let compared = 0
  const { sort } = Array.prototype
  Array.prototype.sort = function (this: unknown[], by?: (a: unknown, b: unknown) => number) {
    return sort.call(this, by === undefined ? undefined : (a, b) => { compared++; return by(a, b) }) as unknown[]
  }
  try {
    const image = denied()
    renderWithDiagnostics(documentOf(paragraph(raw(), ...Array.from({ length: 1000 }, () => image))), { profile: 'article', maxLosses: 1 })
  } finally { Array.prototype.sort = sort }
  expect(compared).toBeLessThan(20_000)
})

describe('a reference to a heading that the profile takes out', () => {
  it('C2-H-177: is no link, also where an included file defines its key', () => {
    const { html, diagnostics } = renderWithDiagnostics('[a [![x](i.png)](javascript:1)][h]\n\n# h\n\n{{ a }}\n',
      { profile: 'comment', includes: { resolver: ({ path }) => ({ text: '[h]: /child\n', id: path }) } })
    expect(html).toBe('<p>[a [img: x]][h]</p>\n<p># h</p>\n<p>{{ a }}</p>')
    expect(listed(diagnostics)).toEqual([`${DENIED} /children/0/children/0/children/1/href`, `${DEGRADED} /children/1`, `${DEGRADED} /children/2`])
  })
})
