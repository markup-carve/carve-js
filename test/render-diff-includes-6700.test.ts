import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, render, renderDiff, type RenderOptions } from '../src/index.ts'

const FILES: Record<string, string> = {
  one: '= One\n',
  sections: '= One\n\nintro\n\n== Sub\n\nmore\n',
  nested: '{{ sections }}\n\ntail\n',
  notes: '::: footnotes\n:::\n',
  blank: '```=html\n  \n```\n',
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

  it.each(['= A\n\n```=html\n  \n```\n\n@\n', '= A\n\n{{ blank }}\n\n@\n'])('keeps a raw HTML line of two spaces in a section: %j', source => {
    const after = source.replace('@', 'new')
    expect(live(diff(source.replace('@', 'old'), after, { rawHtml: true }))).toBe(render(read(after), { rawHtml: true }))
  })

  it('keeps the spaces of added raw HTML beside a renderer', () => {
    const renderers = { 'org.example.x': { version: '1', render: () => ({ type: 'text' as const, value: '' }) } }
    const html = diff('= A\n', '= A\n\n```=html\n<div>\n\u00a0<i>x</i>\n</div>\n```\n', { rawHtml: true, renderers })
    expect(html).toContain('\u00a0<i>x</i>')
  })

  it('compares the block of a renderer at the depth both documents write it at', () => {
    const renderers: RenderOptions['renderers'] = { 'org.example.x': { version: '1', render: (node, host) =>
      host.blockDepth === 0 ? { type: 'text', value: 'x' } : host.blocks(node.children as DocumentNode['children']) } }
    const tree = (url: string): DocumentNode => {
      const document = read(`= A\n\n[a][k]\n\n[k]: ${url}\n`)
      document.extensions = [{ name: 'org.example.x', version: '1', required: false, slots: [] }]
      document.children = document.children.map(node => node.type === 'paragraph'
        ? { type: 'block_extension', name: 'org.example.x', version: '1', children: [node], fallback: [] } : node)
      return document
    }
    expect(renderDiff(tree('/old'), tree('/new'), { renderers })).toMatch(/<del[^]*<ins[^]*href="\/new"/)
  })

  it('gives the renderer of an added or removed block the depth of its own section', () => {
    const renderers = { 'org.example.x': { version: '1',
      render: (_node: unknown, host: { blockDepth: number }) => ({ type: 'text' as const, value: `depth ${host.blockDepth}` }) } }
    const block = { type: 'block_extension' as const, name: 'org.example.x', version: '1', children: [{ type: 'raw_block' as const, format: 'html', value: 'x' }],
      fallback: [] }
    const extensions = [{ name: 'org.example.x', version: '1', required: false, slots: [] }]
    const long = { ...read('== A\n\n=== B\n'), extensions }
    long.children.push(block)
    const short = { ...read('x\n'), extensions }
    expect(renderDiff(short, long, { renderers })).toContain('depth 2')
    expect(renderDiff(long, short, { renderers })).toContain('depth 2')
    const silent = { 'org.example.x': { version: '1', render: () => ({ type: 'text' as const, value: '' }) } }
    const without = { ...read('== A\n\n=== B\n'), extensions }
    expect(renderDiff(without, long, { renderers: silent })).not.toContain('<ins')
    expect(renderDiff(long, without, { renderers: silent })).not.toContain('<del')
  })

  it.each([
    [{ headingShift: 1 }, ''],
    [{ headingShift: 1, roundtrip: true }, ' data-carve-source-level="6"'],
  ])('marks the text of a heading shifted below level six with %j', (options, carrier) => {
    const html = diff('====== Old\n\nbody\n', '====== New\n\nbody\n', options)
    expect(html.replace(/ data-carve-(?!source-level)[\w-]+(?:="[^"]*")?/g, '')).toBe([
      '<section id="New">',
      `  <div${carrier} role="heading" aria-level="7"><del class="carve-diff">Old</del><ins class="carve-diff">New</ins></div>`,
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

  it.each(['', '= A\n\n'])('writes the new block of a renderer that edits its node below %j', head => {
    const extension = (before: string, url: string): DocumentNode => {
      const document = read(`${before}[a][k]\n\n[k]: ${url}\n`)
      document.extensions = [{ name: 'org.example.x', version: '1', required: false, slots: [] }]
      document.children = document.children.map(node => node.type === 'paragraph'
        ? { type: 'block_extension', name: 'org.example.x', version: '1', children: [node], fallback: [] } : node)
      return document
    }
    const renderers: RenderOptions['renderers'] = { 'org.example.x': { version: '1', render: (node, host) =>
      host.blocks([(node.children as DocumentNode['children']).shift()!]) } }
    const html = renderDiff(extension('', '/old'), extension(head, '/new'), { renderers })
    expect(html).toContain('href="/new"')
  })
})
