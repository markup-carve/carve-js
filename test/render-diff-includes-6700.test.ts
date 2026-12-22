import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff, type RenderOptions } from '../src/index.ts'

const FILES: Record<string, string> = {
  one: '= One\n',
  sections: '= One\n\nintro\n\n== Sub\n\nmore\n',
  nested: '{{ sections }}\n\ntail\n',
  notes: '::: footnotes\n:::\n',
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
})
