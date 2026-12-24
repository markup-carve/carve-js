// C2-A-039, C2-L-011: the first node of an authored id in document order wins, also beside footnote bodies.
import { describe, expect, it } from 'vitest'
import { lint, parse, renderWithDiagnostics } from '../src/index.ts'
import { spoilerExtensions } from '../src/extensions/standard/details.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { includes } from './support/includes.ts'

function duplicates(source: string): [string | undefined, number | undefined][] {
  return lint(source).filter((entry) => entry.code === 'duplicate-id').map((entry) => [entry.path, entry.range?.startOffset])
}

const box: ExtensionDefinition = {
  name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'box' },
  transform: (claim) => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.box', version: '1', children: claim.body, fallback: [],
  } : null,
}

const both: ExtensionDefinition = {
  name: 'test.both', version: '1', props: {}, slots: {}, matcher: { form: 'div', name: 'both' },
  transform: (claim) => claim.form === 'div' ? {
    type: 'block_extension', name: 'test.both', version: '1', children: claim.body.slice(1), fallback: claim.body,
  } : null,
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

  it('reads a note in an unused definition once when a snippet copy refers to it', () => {
    const files = { x: '{$s}: link[^inner]\n\n[^inner]: []{#a}\n' }
    const { diagnostics } = renderWithDiagnostics('[^n]: hello\n\n  {{ x }}\n\n{{ $s }}', { includes: includes(files) })
    expect(diagnostics.filter((entry) => entry.code === 'duplicate-id')).toEqual([])
  })

  it('compares the ids of a note that a snippet copy takes from a view outside the walk', () => {
    const files = { x: '{$s}: link[^inner]\n\n[^inner]: []{#a}[]{#a}\n' }
    const { html, diagnostics } = renderWithDiagnostics(':::box\n{{ x }}\n:::\n\n{{ $s }}', { extensions: [box], includes: includes(files) })
    expect(html.match(/id="a"/g)).toHaveLength(2)
    expect(diagnostics.map((entry) => entry.code)).toContain('duplicate-id')
  })

  it('takes the place of a note in the visited view when both views hold it', () => {
    const source = ':::both\n{#a}\n# First\n\n{{ x }}\n:::\n\n</#a>'
    const files = { x: '[^n]\n\n[^n]: {#a}\n  # Second\n' }
    expect(renderWithDiagnostics(source, { extensions: [both], includes: includes(files) }).html).toContain('<a href="#a">First</a>')
  })

  it('reads one view of an extension in a note that a snippet copy takes from a view outside the walk', () => {
    const files = { x: '{$s}: link[^n]\n\n[^n]: t\n\n  :::both\n  {#a}\n  # First\n\n  {#a}\n  # Second\n  :::\n' }
    const source = ':::box\n{{ x }}\n:::\n\n{{ $s }}\n\n</#a>'
    expect(renderWithDiagnostics(source, { extensions: [box, both], includes: includes(files) }).html).toContain('<a href="#a">First</a>')
  })

  it('reserves the own id of a note in an unused definition when a snippet copy refers to it', () => {
    const files = { x: '{$s}: link[^inner]\n\n{#a}\n[^inner]: note\n' }
    const { html } = renderWithDiagnostics('[^n]: hello\n\n  {{ x }}\n\n{{ $s }}\n\n# a', { includes: includes(files) })
    expect(html).toContain('id="a-2"')
  })

  it('keeps the document order of a note that a snippet copy takes from a view outside the walk', () => {
    const files = { x: '{$s}: link[^inner]\n\n[^inner]: {#a}\n  # First\n' }
    const source = ':::box\n{{ x }}\n:::\n\n{{ $s }}\n\n[^m]: {#a}\n  # Second\n\n[^m] </#a>'
    expect(renderWithDiagnostics(source, { extensions: [box], includes: includes(files) }).html).toContain('<a href="#a">First</a>')
  })

  it.each(['x', '[^n]'])('leaves the metadata of a definition out of the reserved ids beside %j', (text) => {
    const tree = parse(`[^n]: b\n\n${text}\n\n# b`, { positions: false })
    const note = tree.children.find((node) => node.type === 'footnote')
    if (note === undefined) throw new Error('no note')
    note.metadata = { title: [{ type: 'span', attrs: { id: 'b' }, children: [{ type: 'text', value: 'q' }] }] }
    expect(renderWithDiagnostics(tree).html).toContain('<section id="b">')
  })

  it('takes no target from an unused definition when a node object stands there too', () => {
    const tree = parse('[^n]: {#a}\n  # Shared\n\n{#a}\n# First\n\nx\n\n</#a>', { positions: false })
    const [note] = tree.children
    const heading = note?.type === 'footnote' ? note.children[0] : undefined
    if (heading === undefined) throw new Error('no heading')
    tree.children.splice(2, 1, heading)
    const shared = { ...tree }
    Object.setPrototypeOf(shared, null)
    expect(renderWithDiagnostics(shared).html).toContain('<a href="#a">First</a>')
  })

  it('takes the first place of a heading that also stands in the long description of an image', () => {
    const tree = parse('![i](/i)\n\n{#a}\n# Second\n\n{#a}\n# First\n\n</#a>', { positions: false })
    const [host, , first] = tree.children
    const image = host?.type === 'paragraph' ? host.children[0] : undefined
    if (image?.type !== 'image' || first?.type !== 'heading') throw new Error('no image or heading')
    image.longDescription = [first]
    const shared = { ...tree }
    Object.setPrototypeOf(shared, null)
    expect(renderWithDiagnostics(shared).html).toContain('<a href="#a">First</a>')
  })

  it('takes the first place of a heading in a used note that an include in an unused definition holds too', () => {
    const tree = parse('[^n]: []{#b}\n\n{#a}\n# Second\n\n[^u]: {#a}\n  # First\n\n[^u] </#a>', { positions: false })
    const [unused, , used] = tree.children
    if (unused?.type !== 'footnote' || used?.type !== 'footnote') throw new Error('no notes')
    unused.children.push({ type: 'include', path: 'foo', file: 'foo', children: [used] })
    tree.stages?.unshift('includeExpansion')
    const shared = { ...tree }
    Object.setPrototypeOf(shared, null)
    expect(renderWithDiagnostics(shared).html).toContain('<a href="#a">First</a>')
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
