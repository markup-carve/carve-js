import { describe, expect, it } from 'vitest'
import { type Block, type DocumentNode, parse, render, renderDiff, type RenderOptions } from '../src/index.ts'

// C2-N-075, C2-H-219, C2-H-220: the change view reads the blocks of an expanded include in its place.

type Files = Readonly<Record<string, string>>

const read = (source: string, files: Files = {}): DocumentNode => parse(source, { includes: { file: 'main.crv',
  resolver: ({ path }) => files[path] === undefined ? { error: 'not-found' } : { id: path, text: files[path] } } })

const DEL = '<del class="carve-diff">'
const INS = '<ins class="carve-diff">'
const CHANGED = `${DEL}old</del>${INS}new</ins> text`
const OLD: Files = { f: 'old text\n', outer: '{{ f }}\n', same: 'same\n', empty: '' }
const NEW: Files = { ...OLD, f: 'new text\n', twin: 'same\n' }

const diff = (source: string, options?: RenderOptions, old = OLD, next = NEW): string =>
  renderDiff(read(source, old), read(source, next), options)

describe('renderDiff of a change in an included file', () => {
  it.each([
    ['at the top', 'top\n\n{{ f }}\n', `<p>top</p>\n<p>${CHANGED}</p>`],
    ['in an include in an include', 'top\n\n{{ outer }}\n', `<p>top</p>\n<p>${CHANGED}</p>`],
    ['in a list item', '- a\n\n  {{ f }}\n', `<ul>\n  <li>a\n    <p>${CHANGED}</p>\n  </li>\n</ul>`],
    ['alone in a list item', '- {{ f }}\n', `<ul>\n  <li>${CHANGED}</li>\n</ul>`],
    ['in a quote', '> {{ f }}\n', `<blockquote><p>${CHANGED}</p></blockquote>`],
    ['in a quote with more', '> a\n>\n> {{ f }}\n', `<blockquote>\n  <p>a</p>\n  <p>${CHANGED}</p>\n</blockquote>`],
    ['in a description', ':: t\n: {{ f }}\n', `<dl>\n  <dt>t</dt>\n  <dd>${CHANGED}</dd>\n</dl>`],
  ])('marks it %s', (_, source, html) => {
    expect(diff(source)).toBe(html)
    expect(diff(source, { roundtrip: true })).toContain(CHANGED)
    expect(diff(source, { profile: 'article' })).toBe(html)
    const decoded = (files: Files): DocumentNode => JSON.parse(JSON.stringify(read(source, files))) as DocumentNode
    expect(renderDiff(decoded(OLD), decoded(NEW))).toBe(html)
  })

  it('marks it in a note and in a div, which change as a whole', () => {
    const note = diff('x[^a]\n\n[^a]: y\n\n    {{ f }}\n')
    expect(note).toContain(`<p>x<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a></p>\n${DEL}\n  <section role="doc-endnotes"`)
    expect(note).toMatch(/<p>old text<a .*<\/del>\n<ins class="carve-diff">.*<p>new text<a /s)
    expect(diff('::: x\n{{ f }}\n:::\n')).toBe(
      `${DEL}\n  <div class="x">\n    <p>old text</p>\n  </div>\n</del>\n${INS}\n  <div class="x">\n    <p>new text</p>\n  </div>\n</ins>`)
  })

  it('pairs the included blocks when the including document changes too', () => {
    expect(renderDiff(read('top a\n\n{{ f }}\n', OLD), read('top b\n\n{{ f }}\n', NEW))).toBe(
      `<p>top ${DEL}a</del>${INS}b</ins></p>\n<p>${CHANGED}</p>`)
  })

  it('reads an included block as a sibling of the blocks around the include', () => {
    expect(renderDiff(read('a\n\n{{ f }}\n', OLD), read('a\n\nold text\n'))).toBe('<p>a</p>\n<p>old text</p>')
    expect(renderDiff(read('> {{ f }}\n', OLD), read('> new text\n'))).toBe(`<blockquote><p>${CHANGED}</p></blockquote>`)
  })

  it('writes the directive and no mark under a profile without includes', () => {
    for (const profile of ['comment', 'minimal'] as const) {
      expect(diff('top\n\n{{ f }}\n', { profile })).toBe('<p>top</p>\n<p>{{ f }}</p>')
      expect(diff('{{ $a }}\n\n{{ f }}\n', { profile }, { f: '{$a}: x\n' }, { f: '{$a}: y\n' }))
        .toBe(`<p>${DEL}x</del>${INS}y</ins></p>\n<p>{{ f }}</p>`)
    }
  })

  it('has no mark for another path to the same blocks', () => {
    for (const options of [{}, { roundtrip: true }]) {
      const next = read('top\n\n{{ twin }}\n', NEW)
      expect(renderDiff(read('top\n\n{{ same }}\n', NEW), next, options)).toBe(render(next, options))
    }
  })

  it('compares an unexpanded include as a block', () => {
    const source = 'top\n\n{{ f }}\n'
    const block = (tag: string, text: string): string => `${tag}\n  <p>${text}</p>\n</${tag.slice(1, 4)}>`
    const [without, within, empty] = [read(source), read(source, NEW), read(source, { f: '' })]
    expect(renderDiff(without, within)).toBe(`<p>top</p>\n${block(DEL, '{{ f }}')}\n${block(INS, 'new text')}`)
    expect(renderDiff(within, without)).toBe(`<p>top</p>\n${block(DEL, 'new text')}\n${block(INS, '{{ f }}')}`)
    expect(renderDiff(empty, within)).toBe(`<p>top</p>\n${block(INS, 'new text')}`)
    expect(renderDiff(without, empty)).toBe(`<p>top</p>\n${block(DEL, '{{ f }}')}`)
  })

  it('writes an unexpanded include on the opening line of its item as render does', () => {
    const lead = (text: string): string => `<ul>\n  <li>${text}\n  </li>\n</ul>`
    expect(renderDiff(read('- {{ f }}\n\n  old\n'), read('- {{ f }}\n\n  new\n')))
      .toBe(lead(`{{ f }}\n    <p>${DEL}old</del>${INS}new</ins></p>`))
    expect(renderDiff(read('- {{ f }}\n', NEW), read('- {{ f }}\n')))
      .toBe(lead(`${INS}{{ f }}</ins>\n    ${DEL}\n      <p>new text</p>\n    </del>`))
    expect(renderDiff(read('- a\n'), read('- a\n- {{ f }}\n'))).toBe(`<ul>\n  <li>a</li>\n  <li>${INS}{{ f }}</ins></li>\n</ul>`)
  })

  it('keeps the ids and sections of included headings', () => {
    const file = (word: string): Files => ({ f: `# H\n\n${word}\n` })
    expect(diff('a </#H>\n\n{{ f }}\n', {}, file('old'), file('new'))).toBe('<p>a <a href="#H">H</a></p>\n' +
      `<section id="H">\n  <h1>H</h1>\n  <p>${DEL}old</del>${INS}new</ins></p>\n</section>`)
  })

  it('marks a link whose definition moves out of the included file', () => {
    expect(renderDiff(read('[x][k]\n\n{{ f }}\n', { f: '[k]: /u\n' }), read('[x][k]\n\n[k]: /u\n')))
      .toBe(`<p>${DEL}[x][k]</del>${INS}<a href="/u">x</a></ins></p>`)
  })

  it('writes the definitions of an included file in the template of render', () => {
    const files: Files = { f: '{$a}: x\n\n{$b}: y\n\n*[H]: z\n' }
    const options = { roundtrip: true }
    const next = read('new\n\n{{ f }}\n', files)
    expect(renderDiff(read('old\n\n{{ f }}\n', files), next, options))
      .toBe(render(next, options).replace('new', `${DEL}old</del>${INS}new</ins>`))
  })

  it('writes the lead of an item behind included definitions on its line', () => {
    const file = (word: string): Files => ({ f: `{$a}: x\n\n${word}\n` })
    for (const options of [{}, { roundtrip: true }]) {
      expect(diff('- {{ f }}\n', options, file('old'), file('new'))).toContain(`<li>${DEL}old</del>${INS}new</ins></li>`)
    }
  })

  it('compares what a document transform leaves of an include', () => {
    const end: Block = { type: 'paragraph', children: [{ type: 'text', value: 'end' }] }
    const extensions = [{ name: 'org.example.end', version: '1', props: {}, slots: {},
      documentTransform: { transform: (view: DocumentNode) => ({ ...view, children: [...view.children, end] }) } }]
    expect(diff('{{ f }}\n', { extensions })).toBe(`<p>${CHANGED}</p>\n<p>end</p>`)
  })

  it('marks it below the depth where the comparison goes on by keys', () => {
    const deep = `${'> '.repeat(70)}{{ f }}\n`
    expect(diff(`${'> '.repeat(70)}{{ g }}\n`, {}, { ...OLD, g: deep }, { ...NEW, g: deep })).toContain(CHANGED)
  })

  it('marks an include at the depth where the comparison goes on by keys', () => {
    for (const depth of [198, 199, 200]) expect(diff(`${'> '.repeat(depth)}{{ f }}\n`)).toContain(CHANGED)
  })

  it('writes deeply nested includes', () => {
    const files = (word: string): Files => Object.fromEntries(Array.from({ length: 16 }, (_, at) =>
      [`f${at}`, `${'> '.repeat(100)}${at === 15 ? word : `{{ f${at + 1} }}`}\n`]))
    const html = diff('{{ f0 }}\n', {}, files('old'), files('new'))
    expect(html).toContain('new')
    expect(html).toContain('old')
  })

  it('keeps the paragraph of an include in a table cell', () => {
    const table = (word: string): DocumentNode => {
      const tree = read('| a |\n\n{{ f }}\n', { f: `{#par}\n${word}\n` })
      const [grid, include] = tree.children as unknown as [{ children: { children: { children: { children: unknown[] }[] }[] }[] }, unknown]
      grid.children[0]!.children[0]!.children[0]!.children = [include]
      return { ...tree, children: [grid] } as unknown as DocumentNode
    }
    const html = renderDiff(table('old'), table('new'))
    expect(html).toContain('<p id="par">new</p>')
    expect(html).toContain(`${DEL}<p>old</p></del>`)
  })

  it('marks no snippet template when another definition of the file changes', () => {
    const file = (url: string): Files => ({ f: `{$a}: apple\n\n[k]: ${url}\n` })
    const options = { roundtrip: true }
    expect(diff('x\n\n{{ f }}\n', options, file('/old'), file('/new'))).toBe(render(read('x\n\n{{ f }}\n', file('/new')), options))
  })

  it('writes one snippet template for a run that an include goes on with', () => {
    const file = (word: string): Files => ({ f: `{$b}: berry\n\n${word}\n` })
    const source = '{$a}: apple\n\n{{ f }}\n'
    const options = { roundtrip: true }
    expect(diff(source, options, file('old'), file('new')))
      .toBe(render(read(source, file('new')), options).replace('new', `${DEL}old</del>${INS}new</ins>`))
  })
})
