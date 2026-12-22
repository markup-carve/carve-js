// C2-A-039, C2-L-011: the first node of an authored id in document order wins, also beside footnote bodies.
import { describe, expect, it } from 'vitest'
import { lint, parse, renderView, renderWithDiagnostics } from '../src/index.ts'
import { spoilerExtensions } from '../src/extensions/standard/details.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { includes } from './support/includes.ts'

function duplicates(source: string): [string | undefined, number | undefined][] {
  return lint(source).filter((entry) => entry.code === 'duplicate-id').map((entry) => [entry.path, entry.range?.startOffset])
}

describe('duplicate-id in document order (#6696)', () => {
  it.each([
    ['an inline note before a span', '^[[]{#a}][]{#a}', '/children/0/children/1', 12],
    ['an unused definition before a span', '[^n]: []{#a}\n\n[]{#a}', '/children/1/children/0', 17],
    ['a referenced definition before a span', '[^n]: []{#a}\n\n[^n][]{#a}', '/children/1/children/1', 21],
    ['a code span in the note', '^[`x`{#a}][]{#a}', '/children/0/children/1', 13],
    ['the spans in a quote', '> ^[[]{#a}][]{#a}', '/children/0/children/0/children/1', 14],
    ['a span before an unused definition', '[]{#a}\n\n[^n]: []{#a}', '/children/1/children/0/children/0', 17],
    ['a duplicate definition that loses', '[^n]: x\n\n[^n]: []{#a}\n\n[]{#a}\n\n[^n]', '/children/2/children/0', 26],
  ])('reports the later id: %s', (_name, source, path, start) => {
    expect(duplicates(source)).toEqual([[path, start]])
  })

  it('reports each later id once', () => {
    expect(duplicates('^[[]{#a}[]{#a}][]{#a}').map(([path]) => path))
      .toEqual(['/children/0/children/0/children/1', '/children/0/children/1'])
  })

  it('compares one view of an extension in an unused definition', () => {
    const codes = lint('[^n]: :spoiler[[x]{#a}]', { extensions: spoilerExtensions }).map((entry) => entry.code)
    expect(codes).toEqual(['unused-footnote-definition'])
  })

  it('orders the ids of the fallback that resolution visits', () => {
    const foo: ExtensionDefinition = {
      name: 'test.foo', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'foo' },
      transform: (claim) => claim.form === 'inline' ? {
        type: 'inline_extension', name: 'test.foo', version: '1',
        children: claim.children.slice(1), fallback: claim.children,
      } : null,
    }
    const { diagnostics } = renderWithDiagnostics(':foo[[A]{#a}[B]{#a}]', { extensions: [foo] })
    expect(diagnostics.map((entry) => [entry.code, entry.range?.startOffset])).toContainEqual(['duplicate-id', 16])
  })

  it('skips the caption that an expanded include in an unused definition hands on', () => {
    const { diagnostics } = renderWithDiagnostics('[^n]: a\n\n  {{ x @code }}\n  ^ [cap]{#a}\n', { includes: includes({ x: 'X\n' }) })
    expect(diagnostics.filter((entry) => entry.code === 'duplicate-id')).toEqual([])
  })

  it('reports an id on a text node of an inline note', () => {
    const tree = parse('[]{#a}^[txt]', { positions: false })
    const paragraph = tree.children[0]
    const note = paragraph?.type === 'paragraph' ? paragraph.children[1] : undefined
    const text = note?.type === 'inline_footnote' ? note.children[0] : undefined
    if (text === undefined) throw new Error('no text')
    text.attrs = { id: 'a' }
    expect(renderWithDiagnostics(tree).diagnostics.map((entry) => entry.path)).toEqual(['/children/0/children/1/children/0'])
  })

  it('compares the ids of an unused definition in an include inside a quote', () => {
    const { diagnostics } = renderWithDiagnostics('> {{ x }}\n\n[]{#a}', { includes: includes({ x: '[^n]: []{#a}\n' }) })
    expect(diagnostics.filter((entry) => entry.code === 'duplicate-id').map((entry) => entry.path)).toEqual(['/children/1/children/0'])
  })

  it.each([
    ['headings', '[^n]: {#a}\n  # First\n\n{#a}\n# Second\n\n[^n] </#a>', '<a href="#a">First</a>'],
    ['captions', '[^n]: x\n\n  {#a}\n  | b |\n  ^ T #: One\n\n{#a}\n| c |\n^ U #: Two\n\n[^n] </#a>', '<a href="#a">T 1</a>'],
    ['a caption host and a heading', '{#a}\n| b |\n^ T #: One\n\n{#a}\n# H\n\n</#a>', '<a href="#a">T 1</a>'],
  ])('C2-H-024: a cross-reference takes the first node of an id among %s', (_name, source, link) => {
    expect(renderWithDiagnostics(source).html).toContain(link)
  })

  it('takes the first place of a heading that stands twice', () => {
    const tree = parse('{#a}\n# First\n\n{#a}\n# Second\n\n</#a>', { positions: false })
    const [first] = tree.children
    if (first === undefined) throw new Error('no heading')
    tree.children.splice(2, 0, first)
    // A copy of a tree without a prototype keeps shared nodes.
    const shared = { ...tree }
    Object.setPrototypeOf(shared, null)
    expect(renderWithDiagnostics(shared).html).toContain('<a href="#a">First</a>')
  })

  it('C2-N-053: resolves an include inside an unused definition in the scope of its file', () => {
    const files = { x: '[^n]: a\n\n  {{ y }}\n\n[r]: /x\n', y: '[text][r]\n\n[r]: /y\n' }
    const tree = JSON.stringify(parse('> {{ x }}', { includes: includes(files), positions: false }))
    expect(tree).toContain('"children":[{"type":"text","value":"text"}],"href":"/y"')
  })

  it('C2-N-092: a snippet copy inside an unused definition keeps the scope of its definition', () => {
    const files = { x: '{{ $s }}\n\n[r]: /child\n' }
    const source = '{$s}: [link][r]\n\n[r]: /root\n\n[^n]: a\n\n  {{ x }}\n'
    for (const text of [source, `${source}\n[^n]\n`]) {
      const tree = JSON.stringify(renderView(text, { includes: includes(files) }))
      // The link in the snippet definition, the root definition of `r` and the copy.
      expect(tree.match(/"href":"\/root"/g)).toHaveLength(3)
    }
  })

  it('C2-N-074: leaves the caption of an expanded include in an unused definition alone', () => {
    const files = { x: '[^n]: a\n\n  {{ y @code }}\n  ^ [cap][r]\n\n[r]: /link\n', y: 'Y\n' }
    const tree = JSON.stringify(parse('> {{ x }}', { includes: includes(files), positions: false }))
    // The definition and the caption of the code block that the include became.
    expect(tree.match(/"href":"\/link"/g)).toHaveLength(2)
  })

  it('reads a wide unused definition', () => {
    expect(parse(`[^n]: ${'*x* '.repeat(70000)}`, { positions: false }).children).toHaveLength(1)
  })

  it('C2-X-032: an id outside the visited view of an extension leaves generated ids alone', () => {
    const foo: ExtensionDefinition = {
      name: 'test.foo', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'foo' },
      transform: (claim) => claim.form === 'inline' ? {
        type: 'inline_extension', name: 'test.foo', version: '1', children: claim.children, fallback: [{ type: 'text', value: 'x' }],
      } : null,
    }
    expect(renderWithDiagnostics('[^n]: :foo[[A]{#a}]\n\n# a', { extensions: [foo] }).html).toContain('id="a"')
  })
})
