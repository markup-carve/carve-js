// markup-carve/carve#8656, and a duplicate id that a document transform copies.
import { describe, expect, it } from 'vitest'
import { type ExtensionDefinition, type ParagraphNode, parse, render, renderDiff, renderWithDiagnostics } from '../public/index.ts'
import { citations, colorSwatch, glossary, index, spoiler, wikilinks, withExtensions } from '../public/extensions.ts'

const bundle = withExtensions(colorSwatch(), spoiler(), wikilinks(), citations())
const line = (html: string): string => `<div class="line-block">\n  <p>${html}</p>\n</div>`

describe('text a renderer places at the start of a line of a line block (C2-H-043, C2-X-035)', () => {
  it.each([
    [':wiki[| x]{.k}', '<span class="k"> x</span>'],
    [':wiki[| x]', ' x'],
    [':color[ nope]{.k}', '<span class="k"> nope</span>'],
    [':cite[ a]{.k}', '<span class="k"> a</span>'],
  ])('writes %s as without a renderer', (source, html) => {
    const block = `::: |\n${source}\n:::\n`
    expect(render(block, bundle)).toBe(line(html))
    expect(render(block, { extensions: bundle.extensions })).toBe(line(html))
  })

  it.each([
    [':spoiler[ x]', '<span class="spoiler"> x</span>'],
    ['a :spoiler[ x]', 'a <span class="spoiler"> x</span>'],
    ['  :spoiler[a  b]  c', '&nbsp;&nbsp;<span class="spoiler">a&nbsp;&nbsp;b</span>&nbsp;&nbsp;c'],
    [':wiki[|]  a', '&nbsp;&nbsp;a'],
  ])('keeps the other runs of %s', (source, html) => {
    expect(render(`::: |\n${source}\n:::\n`, bundle)).toBe(line(html))
  })
})

describe('renderDiff and a heading below level six whose first line writes nothing (C2-H-005)', () => {
  const inserted = (source: string): string => renderDiff(parse('p\n'), parse(source), { headingShift: 1, rawHtml: true })

  it('keeps its later lines unindented', () => {
    expect(inserted('====== `x`{=tex}\n       *New*\n')).toBe(`<del class="carve-diff">
  <p>p</p>
</del>
<section id="New">
  <ins class="carve-diff">
    <div role="heading" aria-level="7">
<strong>New</strong></div>
  </ins>
</section>`)
  })

  it('keeps them behind several such lines, and with a raw div left open', () => {
    expect(inserted('====== `x`{=tex}\n       `y`{=tex}\n       *a*\n')).toContain('aria-level="7">\n\n<strong>a</strong></div>\n  </ins>')
    expect(inserted('====== `x`{=tex}\n       `<div>`{=html}\n')).toContain('aria-level="7">\n<div></div>\n  </ins>')
    expect(inserted('====== a `</div>`{=html} c\n       *b*\n')).toContain('\n<strong>b</strong></div>\n  </ins>')
  })

  it('tells text behind a balanced raw div from a div that starts with raw HTML', () => {
    expect(inserted('====== a `<div>y</div>`{=html}\n       *b*\n')).toContain('</div>\n<strong>b</strong></div>\n  </ins>')
    expect(inserted('{role=heading aria-level=7}\n:::\n``` =html\nabc\n```\n\n*b*\n:::\n'))
      .toContain('\nabc\n    <p><strong>b</strong></p>\n  </div>\n</ins>')
  })

  it.each([['*b*\n', '    <p><strong>b</strong></p>'], ['', '']])('indents a div with the same attributes that holds %j', (body, html) => {
    expect(inserted(`{role=heading aria-level=7}\n:::\n${body}:::\n`))
      .toContain(`  <div role="heading" aria-level="7">\n${html}\n  </div>\n</ins>`)
  })
})

describe('the output budget of an index', () => {
  it.each([':foo[a]', '[a]', '/a/'])('counts the attributes of %s', (term) => {
    const html = render(`:index[${term}{data-v=${'v'.repeat(12000)}}]\n${'\n::: index\n:::\n'.repeat(200)}`, index())
    expect(html.length).toBeLessThan(1_050_000)
    expect(html.length).toBeGreaterThan(900_000)
  })
})

it('counts an attribute of an index term as it is written', () => {
  const indexes = '\n::: index\n:::\n'.repeat(200)
  expect(render(`:index[[a]{data-v="${'&'.repeat(12000)}"}]\n${indexes}`, index()).length).toBeLessThan(1_100_000)
  const dropped = render(`:index[[a]{data-marker=${'v'.repeat(12000)}}]\n${indexes}`, index())
  expect(dropped.match(/class="index-backref"/g)).toHaveLength(200)
})

describe('a duplicate id in a node that a transform copies (C2-A-039)', () => {
  it.each([
    ['references', citations()],
    ['glossary', glossary()],
  ] as const)('is reported once in %s', (kind, extension) => {
    const source = `::: ${kind}\n:: a\n: [x]{#o}\n:: b\n: [y]{#o}\n:: c\n: [z]{#o}\n:::\n`
    const { diagnostics } = renderWithDiagnostics(source, extension)
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['duplicate-id', '/children/0/children/0/children/3/children/0/children/0'],
      ['duplicate-id', '/children/0/children/0/children/5/children/0/children/0'],
    ])
  })

  it('is still reported for another node that a transform gives the id', () => {
    const swap: ExtensionDefinition = { name: 'test.swap', version: '1', props: {}, slots: {}, documentTransform: { transform(view) {
      const spans = (view.children[0] as ParagraphNode).children.filter((node) => node.type === 'span')
      spans[0]!.attrs = { id: 'x' }
      spans[2]!.attrs = { id: 'a' }
      return view
    } } }
    const { diagnostics } = renderWithDiagnostics('[a]{#a} [b]{#x} [c]{#x}\n', { extensions: [swap] })
    expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/4', '/children/0/children/2'])
  })
})
