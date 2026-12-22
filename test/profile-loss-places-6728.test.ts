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
