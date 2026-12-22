// C2-A-039, C2-L-011: the first node of an authored id in document order wins, also beside footnote bodies.
import { describe, expect, it } from 'vitest'
import { lint, parse, renderWithDiagnostics } from '../src/index.ts'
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
})
