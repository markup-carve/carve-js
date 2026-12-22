import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, render, renderDiff, type RenderOptions } from '../src/index.ts'

const FILES: Record<string, string> = {
  one: '= One\n',
  sections: '= One\n\nintro\n\n== Sub\n\nmore\n',
  nested: '{{ sections }}\n\ntail\n',
  notes: '::: footnotes\n:::\n',
  raw: '= One\n\n```=html\n<div>\n<span>x</span>\n</div>\n```\n',
}

const read = (source: string) => parse(source, { includes: { resolver: ({ path }) =>
  FILES[path] === undefined ? { error: 'not-found' } : { text: FILES[path], id: path } } })

const diff = (before: string, after: string, options?: RenderOptions): string => renderDiff(read(before), read(after), options)

const live = (html: string): string => html.replace(/<del class="carve-diff">.*?<\/del>/g, '').replace(/<\/?ins\b[^>]*>/g, '')

describe('C2-H-026, C2-H-219: headings of an expanded include in an HTML diff (#6700)', () => {
  it('nests a later heading in the section of the included one', () => {
    expect(diff('{{ one }}\n\n== Two\n\nold\n', '{{ one }}\n\n== Two\n\nnew\n')).toBe([
      '<section id="One">',
      '  <h1>One</h1>',
      '  <section id="Two">',
      '    <h2>Two</h2>',
      '    <p><del class="carve-diff">old</del><ins class="carve-diff">new</ins></p>',
      '  </section>',
      '</section>',
    ].join('\n'))
  })

  it.each([
    ['several headings', '{{ sections }}\n\n== Two\n\n@\n', undefined],
    ['an include in an include', '{{ nested }}\n\n== Two\n\n@\n', undefined],
    ['two includes', '{{ one }}\n\n{{ sections }}\n\n== Two\n\n@\n', undefined],
    ['the carriers of roundtrip', '{{ sections }}\n\n== Two\n\n@\n', { roundtrip: true }],
    ['no sections', '{{ sections }}\n\n== Two\n\n@\n', { sections: false }],
    ['an included place for the notes', '{{ one }}\n\n== Two\n\n@ x[^a]\n\n{{ notes }}\n\n[^a]: n\n', undefined],
    ['an include below a container', '> {{ sections }}\n\n== Two\n\n@\n', undefined],
  ] as const)('keeps the structure of the ordinary render with %s', (_name, source, options) => {
    const after = source.replace('@', 'new')
    expect(live(diff(source.replace('@', 'old'), after, options))).toBe(render(read(after), options))
  })

  it('marks an added include inside its live sections', () => {
    expect(diff('x\n', '{{ one }}\n\nx\n')).toBe(
      '<section id="One">\n  <ins class="carve-diff">\n    <h1>One</h1>\n  </ins>\n  <p>x</p>\n</section>')
  })

  it.each(['{{ raw }}\n\n@\n', `${FILES['raw']}\n@\n`])('keeps the columns of unchanged raw HTML in a section: %j', source => {
    const after = source.replace('@', 'new')
    expect(live(diff(source.replace('@', 'old'), after, { rawHtml: true }))).toBe(render(read(after), { rawHtml: true }))
  })

  it('gives the renderer of an unchanged block the depth of its section', () => {
    const renderers = { 'org.example.x': { version: '1',
      render: (_node: unknown, host: { blockDepth: number }) => ({ type: 'text' as const, value: `depth ${host.blockDepth}` }) } }
    const tree = (last: string): DocumentNode => {
      const document = read(`= One\n\n${last}\n`)
      document.extensions = [{ name: 'org.example.x', version: '1', required: false, slots: [] }]
      document.children.splice(1, 0, { type: 'block_extension', name: 'org.example.x', version: '1', children: [], fallback: [] })
      return document
    }
    const html = renderDiff(tree('old'), tree('new'), { renderers })
    expect(html).toContain('\n  depth 1\n')
    expect(live(html)).toBe(render(tree('new'), { renderers }))
  })

  it('marks the text of a heading shifted below level six', () => {
    expect(diff('====== Old\n\nbody\n', '====== New\n\nbody\n', { headingShift: 1 })).toBe([
      '<section id="New">',
      '  <div role="heading" aria-level="7"><del class="carve-diff">Old</del><ins class="carve-diff">New</ins></div>',
      '  <p>body</p>',
      '</section>',
    ].join('\n'))
  })

  it('finds the end of a shifted heading behind a div of its raw HTML', () => {
    const heading = (word: string): string => `====== ${word} \`<div>x</div>\`{=html} tail\n`
    expect(diff(heading('Old'), heading('New'), { headingShift: 1, sections: false, rawHtml: true })).toBe(
      '<div role="heading" aria-level="7" id="New-tail"><del class="carve-diff">Old</del><ins class="carve-diff">New</ins>' +
      ' <div>x</div> tail</div>')
  })

  it('compares extension blocks as before where a renderer reads the depth or edits its node', () => {
    const extension = (before: string, url: string): DocumentNode => {
      const document = read(`${before}[a][k]\n\n[k]: ${url}\n`)
      document.extensions = [{ name: 'org.example.x', version: '1', required: false, slots: [] }]
      document.children = document.children.map(node => node.type === 'paragraph'
        ? { type: 'block_extension', name: 'org.example.x', version: '1', children: [node], fallback: [] } : node)
      return document
    }
    const depths: number[] = []
    const renderers: RenderOptions['renderers'] = { 'org.example.x': { version: '1', render: (node, host) => {
      depths.push(host.blockDepth)
      return host.blocks([(node.children as DocumentNode['children']).shift()!])
    } } }
    const html = renderDiff(extension('', '/old'), extension('= A\n\n', '/new'), { renderers })
    expect(html).toContain('href="/new"')
    expect(depths.filter(depth => depth > 0)).toHaveLength(1)
  })
})
