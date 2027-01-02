// C2-H-178, C2-H-216: under `roundtrip` a run of definitions of the after tree is one template in the change view too.
import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, render, renderDiff } from '../public/index.ts'

const diff = (before: string, after: string): string => renderDiff(parse(before), parse(after), { roundtrip: true })
const templates = (html: string): string[] => html.match(/<template[^]*?<\/template>/g) ?? []

describe('the definition runs of a diff', () => {
  it('writes an added abbreviation into the template of its run', () => {
    expect(diff('*[A]: a\n\nA', '*[A]: a\n\n*[B]: b\n\nA')).toBe(
      '<template data-carve-abbreviations>*[A]: a\n\n*[B]: b</template>\n<p><abbr title="a">A</abbr></p>')
  })

  it('marks one template for an added run of snippets', () => {
    expect(diff('x', '{$v}: k\n\n{$w}: {{ $v }}\n\nx')).toBe(
      '<ins class="carve-diff">\n  <template data-carve-snippets>{$v}: k\n\n{$w}: {{ $v }}</template>\n</ins>\n<p>x</p>')
  })

  it('writes one template for an unchanged run', () => {
    expect(diff('{$v}: k\n\n{$w}: {{ $v }}\n\nx', '{$v}: k\n\n{$w}: {{ $v }}\n\ny')).toBe(
      '<template data-carve-snippets>{$v}: k\n\n{$w}: {{ $v }}</template>\n' +
      '<p><del class="carve-diff">x</del><ins class="carve-diff">y</ins></p>')
  })

  it.each([
    ['a deleted block between', '*[A]: a\n\nx\n\n*[B]: b\n\ny', '*[A]: a\n\n*[B]: b\n\ny'],
    ['two kinds', 'x', '*[A]: a\n\n{$v}: k\n\n{$w}: l\n\n*[B]: b\n\nx'],
    ['a comment between', 'x', '*[A]: a\n\n%% c\n\n*[B]: b\n\nx'],
    ['a section', '# h\n\nx', '# h\n\n{$v}: k\n\n{$w}: l\n\ny'],
  ])('writes the templates of render: %s', (_name, before, after) => {
    expect(templates(diff(before, after))).toEqual(templates(render(after, { roundtrip: true })))
  })

  it.each([
    ['an included abbreviation in front', '{{ f }}\n\n*[B]: b'],
    ['an included abbreviation between', '*[A]: a\n\n{{ f }}\n\n*[B]: b'],
  ])('writes the templates of render: %s', (_name, definitions) => {
    const read = (source: string): DocumentNode => parse(source, { includes: { resolver: () => ({ text: '*[H]: z\n', id: 'f' }) } })
    const after = read(`${definitions}\n\ny`)
    const html = renderDiff(read(`${definitions}\n\nx`), after, { roundtrip: true })
    expect(templates(html)).toEqual(templates(render(after, { roundtrip: true })))
    expect(html).toContain('*[B]: b')
  })

  it.each([
    ['a list', '- {{ f }}'],
    ['a list in front of a definition', '- {{ f }}\n\n{$w}: l'],
    ['a directive', 'a[^1]\n\n::: footnotes\n{{ f }}\n:::\n\n[^1]: n'],
    ['an included container', '{{ g }}\n\n{$w}: l'],
    ['a section', '# H\n\n> {{ f }}'],
  ])('writes the template of an include in %s once', (_name, block) => {
    const files: Record<string, string> = { f: '{$v}: k\n', g: '> {{ f }}\n' }
    const read = (source: string): DocumentNode => parse(source, {
      includes: { resolver: ({ path }: { path: string }) => ({ text: files[path] ?? '', id: path }) } })
    const after = read(`${block}\n\ny {{ $v }}`)
    expect(templates(render(after, { roundtrip: true }))).toHaveLength(1)
    for (const before of [`${block}\n\nx {{ $v }}`, 'x']) {
      expect(templates(renderDiff(read(before), after, { roundtrip: true })).map((html) => html.replace(/\n {2}(?=\S)/g, '\n')))
        .toEqual(templates(render(after, { roundtrip: true })))
    }
  })

  it('marks a definition that an include adds to a container', () => {
    const read = (source: string): DocumentNode => parse(source, { includes: { resolver: () => ({ text: '{$v}: k\n', id: 'f' }) } })
    expect(renderDiff(read('> x'), read('> x\n>\n> {{ f }}'), { roundtrip: true }))
      .toContain('<ins class="carve-diff">\n  <template data-carve-snippets')
  })
})
