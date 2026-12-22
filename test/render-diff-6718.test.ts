import { describe, expect, it } from 'vitest'
import { type Block, type DocumentNode, type Node, parse, render, renderDiff, type RenderOptions } from '../src/index.ts'

type Renderers = NonNullable<RenderOptions['renderers']>

const NAME = 'org.example.x'
const EXTENSIONS = [{ name: NAME, version: '1', required: false, slots: [] }]
const FILES: Record<string, string> = { raw: '```=html\nHOST\n```\n', two: '```=html\nHOST\n```\n\n```=html\nHOST\n```\n', blank: '```=html\n  \n```\n' }

const renderer = (render: Renderers[string]['render']): Renderers => ({ [NAME]: { version: '1', render: render! } })

/** Puts each block that `chosen` takes into an extension block. */
function wrap(node: Node, chosen: (node: Node) => boolean): void {
  if (!('children' in node) || !node.children) return
  const children = node.children as Node[]
  for (const [at, child] of children.entries()) {
    if (chosen(child)) children[at] = { type: 'block_extension', name: NAME, version: '1', children: [child as Block], fallback: [] }
    else wrap(child, chosen)
  }
}

function read(source: string, chosen: (node: Node) => boolean): DocumentNode {
  const document = parse(source, { includes: { resolver: ({ path }) => ({ text: FILES[path] ?? '', id: path }) } })
  document.extensions = EXTENSIONS
  wrap(document, chosen)
  return document
}

const isLink = (node: Node): boolean => node.type === 'paragraph' && node.children[0]?.type === 'link'
const linked = (body: string, url: string): DocumentNode => read(`= A\n\n${body}\n\n[k]: ${url}\n`, isLink)

const CONTAINERS = [
  ['a quote', '> [a][k]', 2],
  ['a quote with a caption', '> [a][k]\n^ c', 3],
  ['a quote in a quote', '> > [a][k]', 3],
  ['an item', '- x\n\n  [a][k]', 3],
  ['an item without lead text', '- [a][k]', 3],
  ['a quote in an item', '- x\n\n  > [a][k]', 4],
  ['a list in a quote', '> - x\n>\n>   [a][k]', 4],
  ['a description', ':: t\n: x\n\n  [a][k]', 3],
  ['a div', '::: note\n[a][k]\n:::', 2],
] as const

describe('C2-H-219, C2-H-222: custom renderers in an HTML diff (#6718)', () => {
  it.each(CONTAINERS)('gives a renderer in %s the depth that render gives it', (_name, body, depth) => {
    const depths = (write: (renderers: Renderers) => string): Set<number> => {
      const seen = new Set<number>()
      write(renderer((node, host) => { seen.add(host.blockDepth); return host.blocks(node.children as Block[]) }))
      return seen
    }
    expect(depths((renderers) => render(linked(body, '/new'), { renderers }))).toEqual(new Set([depth]))
    expect(depths((renderers) => renderDiff(linked(body, '/old'), linked(body, '/new'), { renderers }))).toEqual(new Set([depth]))
  })

  it.each(CONTAINERS)('marks a change that a renderer in %s shows at its depth only', (_name, body, depth) => {
    const renderers = renderer((node, host) => host.blockDepth === depth ? host.blocks(node.children as Block[])
      : { type: 'text', value: 'x' })
    const html = renderDiff(linked(body, '/old'), linked(body, '/new'), { renderers })
    expect(html).toMatch(/<del class="carve-diff">[^]*href="\/old"[^]*<\/del>\s*<ins class="carve-diff">[^]*href="\/new"/)
  })

  it('gives a renderer in the place of the notes its depth', () => {
    const body = '::: footnotes\n[a][k]\n:::\n\nx[^n]\n\n[^n]: note'
    const depths = (write: (renderers: Renderers) => string): Set<number> => {
      const seen = new Set<number>()
      write(renderer((node, host) => { seen.add(host.blockDepth); return host.blocks(node.children as Block[]) }))
      return seen
    }
    const ordinary = depths((renderers) => render(linked(body, '/new'), { renderers }))
    expect(depths((renderers) => renderDiff(linked(body, '/old'), linked(body, '/new'), { renderers }))).toEqual(ordinary)
  })

  it('finds no change where a quote only moves into a deeper section', () => {
    const renderers = renderer((_node, host) => ({ type: 'text', value: `depth ${host.blockDepth}` }))
    const html = renderDiff(read('= A\n\n> [a][k]\n\n[k]: /u\n', isLink), read('= A\n\n== B\n\n> [a][k]\n\n[k]: /u\n', isLink), { renderers })
    expect(html).toContain('depth 3')
    expect(html).not.toContain('depth 2')
  })

  it.each(['[a][k]', '> [a][k]', '- x\n\n  [a][k]'])('marks both sides of a renderer that empties its node: %j', (body) => {
    const emptying = renderer((node, host) => host.blocks((node.children as Block[]).splice(0)))
    const keeping = renderer((node, host) => host.blocks(node.children as Block[]))
    const html = renderDiff(linked(body, '/old'), linked(body, '/new'), { renderers: emptying })
    expect(html).toBe(renderDiff(linked(body, '/old'), linked(body, '/new'), { renderers: keeping }))
    if (body === '[a][k]') expect(html).toBe(['<section id="A">', '  <h1>A</h1>', '  <del class="carve-diff">',
      '    <p><a href="/old">a</a></p>', '  </del>', '  <ins class="carve-diff">', '    <p><a href="/new">a</a></p>',
      '  </ins>', '</section>'].join('\n'))
  })

  it.each(['{{ raw }}', '{{ two }}'])('writes no marker around silent extensions in the include %s', (include) => {
    const silent = { rawHtml: true, renderers: renderer(() => ({ type: 'text', value: '' })) }
    const raw = (node: Node): boolean => node.type === 'raw_block'
    const [without, within] = [read('= A\n', raw), read(`= A\n\n${include}\n`, raw)]
    expect(renderDiff(without, within, silent)).toBe('<section id="A">\n  <h1>A</h1>\n</section>')
    expect(renderDiff(within, without, silent)).toBe('<section id="A">\n  <h1>A</h1>\n</section>')
  })

  it('keeps the marker around blank raw HTML of an added include', () => {
    const options = { rawHtml: true, renderers: renderer(() => ({ type: 'text', value: '' })) }
    expect(renderDiff(read('= A\n', () => false), read('= A\n\n{{ blank }}\n', () => false), options)).toContain('<ins')
  })

  it('shows a renderer in an added include its own raw HTML only', () => {
    const renderers = renderer((node) => {
      if ((node.children as Block[]).some((child) => child.type === 'raw_block' && child.value.trim() !== '')) throw new Error('not blank')
      return { type: 'text', value: '' }
    })
    const include = read('= A\n\n{{ blank }}\n', (node) => node.type === 'raw_block')
    expect(renderDiff(read('= A\n', () => false), include, { rawHtml: true, strictLosses: true, renderers }))
      .toBe('<section id="A">\n  <h1>A</h1>\n</section>')
  })

  it('keeps the marker around blank raw HTML in the fallback of an extension', () => {
    const include = read('= A\n\n{{ blank }}\n', (node) => node.type === 'raw_block')
    const failing = renderer(() => { throw new Error('no') })
    const other = { [NAME]: { ...failing[NAME]!, version: '2' } }
    const fill = (node: Node): void => {
      if (node.type === 'block_extension') node.fallback = node.children.splice(0) as Block[]
      else if ('children' in node) for (const child of (node.children ?? []) as Node[]) fill(child)
    }
    fill(include)
    for (const renderers of [failing, other]) {
      expect(renderDiff(read('= A\n', () => false), include, { rawHtml: true, renderers })).toContain('<ins')
    }
  })

  it('keeps the nonbreaking space of raw HTML beside a rendered extension in a container', () => {
    FILES['mixed'] = '[a][k]\n\n```=html\n<div>\n\u00a0<i>x</i>\n</div>\n```\n'
    const source = (word: string): DocumentNode => read(`> {{ mixed }}\n>\n> ${word}\n\n[k]: /u\n`, isLink)
    const renderers = renderer((node, host) => host.blocks(node.children as Block[]))
    expect(renderDiff(source('old'), source('new'), { rawHtml: true, renderers })).toContain('\u00a0<i>x</i>')
  })

  it('reports no strict loss at a depth that the old document never writes', () => {
    const at = (head: string, url: string): DocumentNode => read(`${head}[a][k]\n\n[k]: ${url}\n`, isLink)
    const seen: string[] = []
    const renderers = renderer((node, host) => {
      const old = JSON.stringify(node).includes('/old')
      seen.push(`${old ? 'old' : 'new'} ${host.blockDepth}`)
      if (old && host.blockDepth === 1) throw new Error('no old link at depth one')
      return host.blocks(node.children as Block[])
    })
    const html = renderDiff(at('', '/old'), at('= A\n\n', '/new'), { renderers, strictLosses: true })
    expect(seen).toContain('old 1')
    expect(html).toMatch(/<del[^]*href="\/old"[^]*<ins[^]*href="\/new"/)
  })
})
