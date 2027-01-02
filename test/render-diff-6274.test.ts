import { describe, expect, it } from 'vitest'
import cases from '../data/conformance/diff-render.json'
import { listTable } from '../extensions/blocks/list-table.ts'
import { glossary } from '../src/extensions/glossary.ts'
import {
  decodeTree, element, fragment, type OutputNode, parse, type ParseOptions, type Profile, render, renderDiff, type RenderOptions, text,
} from '../src/index.ts'
import { importDocument } from '../public/index.ts'

interface Case {
  id: string
  before: string
  after: string
  options?: Omit<RenderOptions, 'extensions' | 'renderers'> & { extensions?: string[], renderers?: Record<string, string> }
  expected: { html: string }
}

/** The options of a case, with the bundle that `extensions` and `renderers` name: the glossary or the list table. */
function optionsOf({ options: { extensions, renderers, ...options } = {} }: Case): RenderOptions {
  if (extensions === undefined && renderers === undefined) return options
  if (renderers === undefined) {
    expect(extensions).toEqual(['carve.listTable'])
    return { ...options, extensions: listTable().extensions }
  }
  expect({ extensions, renderers }).toEqual({
    extensions: ['carve.glossary'], renderers: { 'carve.glossary': 'standard', 'carve.term': 'standard' },
  })
  return { ...options, ...glossary() }
}

describe('renderDiff staged cases', () => {
  for (const row of cases.cases as Case[]) {
    it(row.id, () => {
      const options = optionsOf(row)
      const reading: ParseOptions = { positions: false, ...(options.extensions === undefined ? {} : { extensions: options.extensions }) }
      expect(renderDiff(parse(row.before, reading), parse(row.after, reading), options))
        .toBe(row.expected.html)
    })
  }
  it('does not alter ordinary rendering', () => {
    const source = 'Same.\n'
    const document = parse(source)
    expect(renderDiff(document, document)).toBe(render(source))
  })
})

describe('renderDiff sibling shapes', () => {
  it('keeps structural list items and marks their content', () => {
    const html = renderDiff(parse('- One\n'), parse('- One\n- Two\n'))
    expect(html).toContain('<li><ins class="carve-diff">Two</ins></li>')
    expect(html).not.toContain('<ins class="carve-diff"><li>')
  })
  it('keeps the heading element and unique live id', () => {
    const html = renderDiff(parse('# Old\n'), parse('# New\n'))
    expect(html).toContain('<h1><del class="carve-diff">Old</del><ins class="carve-diff">New</ins></h1>')
    expect(html.match(/id="New"/g)).toHaveLength(1)
  })
  it('marks a new row inside each table cell', () => {
    const html = renderDiff(parse('|= H |\n| a |\n'), parse('|= H |\n| a |\n| b |\n'))
    expect(html).toContain('<tr><td><ins class="carve-diff">b</ins></td></tr>')
  })
  it('keeps quote markup around changed text', () => {
    const html = renderDiff(parse('> Old.\n'), parse('> New.\n'))
    expect(html).toBe('<blockquote><p><del class="carve-diff">Old</del><ins class="carve-diff">New</ins>.</p></blockquote>')
  })
  it('does not duplicate deleted authored ids', () => {
    const html = renderDiff(parse('{#same .old}\nOld.\n'), parse('{#same}\nNew.\n'))
    expect(html.match(/id="same"/g)).toHaveLength(1)
  })
})

it('marks a change within a multi-block quote', () => {
  const html = renderDiff(parse('> Old.\n>\n> Stable.\n'), parse('> New.\n>\n> Stable.\n'))
  expect(html).toContain('<p><del class="carve-diff">Old</del><ins class="carve-diff">New</ins>.</p>')
  expect(html).toContain('<p>Stable.</p>')
})

it('keeps nested list markup balanced when a child changes', () => {
  const html = renderDiff(parse('- a\n  - old\n'), parse('- a\n  - new\n'))
  expect(html.match(/<li\b/g)).toHaveLength(2)
  expect(html.match(/<\/li>/g)).toHaveLength(2)
  expect(html.match(/<li>a/g)).toHaveLength(1)
  expect(html).toContain('old')
  expect(html).toContain('new')
})

it('keeps generated heading ids unique across separately rendered blocks', () => {
  const before = parse('# Same\n\n# Same\n')
  const after = parse('# Same\n\n# Same\n\nExtra.\n')
  const html = renderDiff(before, after)
  expect(html).toContain('id="Same"')
  expect(html).toContain('id="Same-2"')
  expect(html.match(/id="Same"/g)).toHaveLength(1)
})

it('writes the live footnote section once and keeps its ids unique', () => {
  const before = parse('A note[^x].\n\n[^x]: Old.\n')
  const after = parse('A note[^x].\n\n[^x]: New.\n\nExtra.\n')
  const html = renderDiff(before, after)
  expect(html.match(/id="fn1"/g)).toHaveLength(1)
  expect(html.match(/id="fnref1"/g)).toHaveLength(1)
  expect(html).toContain('Old.')
  expect(html).toContain('New.')
})

it('compares registered document transform views', () => {
  const options = { extensions: [{ name: 'host.suffix', version: '1', props: {}, slots: {},
    documentTransform: { transform: (view: ReturnType<typeof parse>) => {
      const paragraph = view.children[0]
      if (paragraph?.type === 'paragraph') paragraph.children.push({ type: 'text', value: '!' })
      return view
    } } }] }
  expect(renderDiff(parse('Old.'), parse('New.'), options)).toContain('<ins class="carve-diff">New</ins>')
  expect(renderDiff(parse('Same.'), parse('Same.'), options)).toBe(render(parse('Same.'), options))
})

it('marks deleted table body cells inside a required row group', () => {
  const html = renderDiff(parse('|= H |\n| a |\n'), parse('|= H |\n'))
  expect(html).toContain('<tbody>')
  expect(html).toContain('<td><del class="carve-diff">a</del></td>')
})

it('keeps old and new table cell attributes when they differ', () => {
  const html = renderDiff(parse('|= H |\n|{.old} a |\n'), parse('|= H |\n|{.new} a |\n'))
  expect(html).toContain('<td class="old"><del class="carve-diff">a</del></td>')
  expect(html).toContain('<td class="new"><ins class="carve-diff">a</ins></td>')
  expect(html).toContain('</tr>')
})

it('escapes opaque code renderer HTML in deleted content', () => {
  const html = renderDiff(parse('```\nold\n```\n'), parse(''), { codeBlockRenderer: () => '<b>host</b>' })
  expect(html).toContain('&lt;b&gt;host&lt;/b&gt;')
  expect(html).not.toContain('<b>host</b>')
})

it('keeps new content inside its after heading section', () => {
  const before = parse('# Same\n')
  const after = parse('# Same\n\nExtra.\n')
  const html = renderDiff(before, after)
  expect(html).toContain('<section id="Same">\n  <h1>Same</h1>')
  expect(html).toContain('<ins class="carve-diff">\n    <p>Extra.</p>\n  </ins>')
  expect(html.indexOf('<p>Extra.</p>')).toBeLessThan(html.indexOf('</section>'))
})

it('uses Unicode 18 letter classes for diff tokens', () => {
  const letter = '\u{3d000}'
  const html = renderDiff(parse(`a${letter}\n`), parse(`b${letter}\n`))
  expect(html).toContain(`<del class="carve-diff">a${letter}</del><ins class="carve-diff">b${letter}</ins>`)
})

it('keeps captioned quote markup balanced and compares its caption', () => {
  const html = renderDiff(parse('> q\n  ^ Old\n'), parse('> q\n  ^ New\n'))
  expect(html).toContain('<blockquote>')
  expect(html).toContain('</blockquote>')
  expect(html).toContain('<figcaption><del class="carve-diff">Old</del><ins class="carve-diff">New</ins></figcaption>')
  expect(html.match(/<figure>/g)).toHaveLength(1)
})

it('compares captions on tables and image figures', () => {
  const table = renderDiff(parse('| a |\n  ^ Old\n'), parse('| a |\n  ^ New\n'))
  const image = renderDiff(parse('![x](a)\n  ^ Old\n'), parse('![x](a)\n  ^ New\n'))
  expect(table).toContain('<caption><del class="carve-diff">Old</del><ins class="carve-diff">New</ins></caption>')
  expect(image).toContain('<figcaption><del class="carve-diff">Old</del><ins class="carve-diff">New</ins></figcaption>')
  expect(image).toContain('<img src="a" alt="x">')
})

it('retains id-shaped visible text in deleted content', () => {
  const html = renderDiff(parse('{#x}\nOld id="x".\n'), parse(''), { smartTypography: false })
  expect(html).toContain('Old id="x".')
  expect(html).not.toContain('<p id="x"')
})

it('marks definition text inside required dt and dd elements', () => {
  const html = renderDiff(parse(':: Term\n: Definition old\n'), parse(':: Term\n: Definition new\n'))
  expect(html).toContain('<dl>')
  expect(html).toContain('<dt>Term</dt>')
  expect(html).toContain('<dd>Definition <del class="carve-diff">old</del><ins class="carve-diff">new</ins></dd>')
  expect(html.match(/<dl>/g)).toHaveLength(1)
})

it('marks a code block edit within one list item', () => {
  const html = renderDiff(parse('- ```\n  old\n  ```\n'), parse('- ```\n  new\n  ```\n'))
  expect(html.match(/<li\b/g)).toHaveLength(1)
  expect(html).toContain('<del class="carve-diff">')
  expect(html).toContain('<ins class="carve-diff">')
  expect(html).toContain('old')
  expect(html).toContain('new')
})

it('marks a link changed by its reference definition', () => {
  const html = renderDiff(parse('[x][id]\n\n[id]: https://old.test\n'),
    parse('[x][id]\n\n[id]: https://new.test\n'))
  expect(html).toContain('<del class="carve-diff"><a href="https://old.test">x</a></del>')
  expect(html).toContain('<ins class="carve-diff"><a href="https://new.test">x</a></ins>')
})

it('keeps a deleted table head before the surviving body', () => {
  const html = renderDiff(parse('|= H |\n| a |\n'), parse('| a |\n'))
  expect(html.indexOf('<thead>')).toBeLessThan(html.indexOf('<tbody>'))
  expect(html).toContain('<th scope="col"><del class="carve-diff">H</del></th>')
})

it('preserves the live task checkbox when its text changes', () => {
  const html = renderDiff(parse('- [ ] old\n'), parse('- [ ] new\n'))
  expect(html).toContain('<input type="checkbox" disabled aria-label="new">')
  expect(html).toContain('<del class="carve-diff">old</del><ins class="carve-diff">new</ins>')
})

it('marks a newly empty table cell', () => {
  const html = renderDiff(parse('| a |\n'), parse('| a |\n| |\n'))
  expect(html).toContain('<td><ins class="carve-diff"></ins></td>')
})

it('aligns a long paragraph with bounded score storage', () => {
  const before = Array.from({ length: 1_200 }, (_, index) => `old${index}`).join(' ')
  const after = Array.from({ length: 1_200 }, (_, index) => `new${index}`).join(' ')
  const html = renderDiff(parse(`${before}\n`), parse(`${after}\n`))
  expect(html).toContain('old0')
  expect(html).toContain('new1199')
  expect(html).toContain('<del class="carve-diff">')
  expect(html).toContain('<ins class="carve-diff">')
})

it('marks a changed standalone image as a whole element', () => {
  const html = renderDiff(parse('![x](a)\n'), parse('![x](b)\n'))
  expect(html).toContain('<del class="carve-diff">\n  <img src="a" alt="x">\n</del>')
  expect(html).toContain('<ins class="carve-diff">\n  <img src="b" alt="x">\n</ins>')
})

it('keeps generated ids unique across host-rendered blocks', () => {
  const after = parse('')
  after.extensions = [{ name: 'ex.box', version: '1', required: false, slots: [] }]
  after.children = [
    { type: 'block_extension', name: 'ex.box', version: '1', children: [], fallback: [] },
    { type: 'block_extension', name: 'ex.box', version: '1', children: [], fallback: [] },
  ]
  const box = (render: (id: string) => OutputNode) => ({ renderers: { 'ex.box': { version: '1',
    render: (_node: unknown, host: { nextId(prefix: string): string }) => render(host.nextId('box')) } } })
  const options = box((id) => element('a', [['id', id], ['href', `#${id}`]], [text('box')]))
  const html = renderDiff(parse(''), after, options)
  expect(html.match(/id="box-1"/g)).toHaveLength(1)
  expect(html.match(/id="box-2"/g)).toHaveLength(1)
  expect(html).toContain('href="#box-1"')
  expect(html).toContain('href="#box-2"')
  const withDeletedLink = renderDiff(parse('[gone](https://old.test)\n'), after, options)
  expect(withDeletedLink).toContain('href="https://old.test"')
  expect(withDeletedLink).toContain('href="#box-2"')
  // C2-X-085: the host serializes the output, so its attributes are always double-quoted.
  const quotedAngle = box((id) => element('a', [['title', 'x>y'], ['id', id], ['href', `#${id}`]], [text('box')]))
  const angleHtml = renderDiff(parse(''), after, quotedAngle)
  expect(angleHtml.match(/id="box-1"/g)).toHaveLength(1)
  expect(angleHtml.match(/id="box-2"/g)).toHaveLength(1)
  expect(angleHtml).toContain('title="x&gt;y" id="box-2" href="#box-2"')
  const withLabel = box((id) => fragment([element('label', [['for', id]], [text('box')]), element('input', [['id', id]])]))
  expect(renderDiff(parse(''), after, withLabel)).toContain('<label for="box-2">box</label><input id="box-2">')
})

it('marks a changed inline extension fallback', () => {
  const document = (value: string): ReturnType<typeof parse> => {
    const tree = parse('x')
    tree.extensions = [{ name: 'org.example.badge', version: '1', required: false, slots: [] }]
    const paragraph = tree.children[0]
    if (paragraph?.type === 'paragraph') paragraph.children = [{ type: 'inline_extension',
      name: 'org.example.badge', version: '1', children: [], fallback: [{ type: 'text', value }] }]
    return tree
  }
  const html = renderDiff(document('old'), document('new'))
  expect(html).toContain('<del class="carve-diff">old</del>')
  expect(html).toContain('<ins class="carve-diff">new</ins>')
})

it('marks reference changes inside table and definition content', () => {
  const oldRef = '\n\n[id]: https://old.test\n'
  const newRef = '\n\n[id]: https://new.test\n'
  const table = renderDiff(parse(`| [x][id] |${oldRef}`), parse(`| [x][id] |${newRef}`))
  const definitions = renderDiff(parse(`:: Term\n: [x][id]${oldRef}`),
    parse(`:: Term\n: [x][id]${newRef}`))
  expect(table).toContain('<td><del class="carve-diff"><a href="https://old.test">x</a></del>')
  expect(table).toContain('<ins class="carve-diff"><a href="https://new.test">x</a></ins></td>')
  expect(definitions).toContain('<dd><del class="carve-diff"><a href="https://old.test">x</a></del>')
  expect(definitions).toContain('<ins class="carve-diff"><a href="https://new.test">x</a></ins></dd>')
})

it('keeps an unchanged host-rendered block unmarked', () => {
  const before = parse('```\na\n```\n\nOld.\n')
  const after = parse('```\na\n```\n\nNew.\n')
  const html = renderDiff(before, after, { codeBlockRenderer: () => '<b>host</b>' })
  expect(html).toContain('<b>host</b>')
  expect(html).not.toContain('&lt;b&gt;host&lt;/b&gt;')
  expect(html).toContain('<del class="carve-diff">Old</del>')
})

it('keeps endnotes at their explicit directive', () => {
  const before = parse('A note[^x].\n\n[^x]: Old.\n\n::: footnotes\n:::\n\nOther.\n')
  const after = parse('A note[^x].\n\n[^x]: Old.\n\n::: footnotes\n:::\n\nNew.\n')
  const html = renderDiff(before, after)
  expect(html.indexOf('<section role="doc-endnotes"')).toBeLessThan(html.indexOf('New'))
  expect(html.match(/id="fn1"/g)).toHaveLength(1)
})

it('selects generated endnotes when authored raw HTML uses the same section tag', () => {
  const raw = '```=html\n<section role="doc-endnotes">Authored</section>\n```\n\n'
  const before = parse(`${raw}A note[^x].\n\n[^x]: Old.\n`)
  const after = parse(`${raw}A note[^x].\n\n[^x]: New.\n`)
  const html = renderDiff(before, after, { rawHtml: true })
  expect(html).toContain('<section role="doc-endnotes">Authored</section>')
  expect(html).toContain('<li id="fn1">')
  expect(html.match(/id="fn1"/g)).toHaveLength(1)
})

it('keeps nested imported tables within complete change markers', () => {
  const before = '<table><tr><td>z<table><tr><td>old</td></tr></table></td></tr></table>'
  const after = before.replace('old', 'new')
  const html = renderDiff(importDocument(before, { from: 'html' }).tree,
    importDocument(after, { from: 'html' }).tree)
  expect(html).toMatch(/<del class="carve-diff">[\s\S]*<table>[\s\S]*<\/table>[\s\S]*<\/del>/)
  expect(html).toMatch(/<ins class="carve-diff">[\s\S]*<table>[\s\S]*<\/table>[\s\S]*<\/ins>/)
})

it('keeps nested imported definitions within complete change markers', () => {
  const before = '<dl><dt>T</dt><dd>z<dl><dt>Inner</dt><dd>old</dd></dl></dd></dl>'
  const after = before.replace('old', 'new')
  const html = renderDiff(importDocument(before, { from: 'html' }).tree,
    importDocument(after, { from: 'html' }).tree)
  expect(html).toMatch(/<del class="carve-diff">[\s\S]*<dl>[\s\S]*<\/dl>[\s\S]*<\/del>/)
  expect(html).toMatch(/<ins class="carve-diff">[\s\S]*<dl>[\s\S]*<\/dl>[\s\S]*<\/ins>/)
})

it('keeps empty and repeated footnotes directives in changed documents', () => {
  const empty = renderDiff(parse('Old.\n\n::: footnotes\n:::\n'), parse('New.\n\n::: footnotes\n:::\n'))
  expect(empty).toContain('<div class="footnotes">')
  const before = parse('Old[^x].\n\n[^x]: Note.\n\n::: footnotes\n:::\n\n::: footnotes\n:::\n')
  const after = parse('New[^x].\n\n[^x]: Note.\n\n::: footnotes\n:::\n\n::: footnotes\n:::\n')
  const html = renderDiff(before, after)
  expect(html.match(/id="fn1"/g)).toHaveLength(1)
  expect(html).toContain('<div class="footnotes">')
})

it('marks removed endnotes beside a surviving empty directive', () => {
  const before = parse('Old[^x].\n\n[^x]: Note.\n\n::: footnotes\n:::\n')
  const after = parse('New.\n\n::: footnotes\n:::\n')
  const html = renderDiff(before, after)
  expect(html).toContain('<del class="carve-diff">')
  expect(html).toContain('role="doc-endnotes"')
  expect(html).toContain('<div class="footnotes">')
})

it('keeps the live ordinal after a deleted ordered-list item', () => {
  const html = renderDiff(parse('1. A\n2. B\n'), parse('1. B\n'))
  expect(html).toContain('<li value="1">B</li>')
  expect(html).toContain('<del class="carve-diff">A</del>')
})

it('retains the live checkbox in a nested task item', () => {
  const html = renderDiff(parse('- [ ] old\n  - child\n'), parse('- [ ] new\n  - child\n'))
  expect(html).toContain('<input type="checkbox" disabled aria-label="new">')
  expect(html).toContain('<del class="carve-diff">old</del><ins class="carve-diff">new</ins>')
  expect(html.match(/<input\b/g)).toHaveLength(1)
})

it('marks a caption link changed by its reference definition', () => {
  const before = parse('| a |\n  ^ [x][id]\n\n[id]: https://old.test\n')
  const after = parse('| a |\n  ^ [x][id]\n\n[id]: https://new.test\n')
  const html = renderDiff(before, after)
  expect(html).toContain('<caption><del class="carve-diff"><a href="https://old.test">x</a></del>')
  expect(html).toContain('<ins class="carve-diff"><a href="https://new.test">x</a></ins></caption>')
})

it('does not mark an unchanged block when its source line shifts', () => {
  const before = parse('```\na\n```\n')
  const after = parse('New.\n\n```\na\n```\n')
  const html = renderDiff(before, after, { sourceLines: true })
  expect(html).toContain('<pre data-source-line="3"><code>a')
  expect(html).toContain('<ins class="carve-diff">')
  expect(html).not.toContain('<del class="carve-diff">')
})

describe('renderDiff notes under a profile (#6452)', () => {
  it('writes no endnotes when the profile degrades every reference', () => {
    const before = parse('{$a}: x\n\n{{ $a }}\n')
    const after = parse('{$s}: [^n]\n\n{{ $s }} and {{ $s }}.\n\n[^n]: Note\n')
    expect(renderDiff(before, after, { profile: 'comment' })).toBe('<p><ins class="carve-diff">[^n]</ins>' +
      '<del class="carve-diff">x</del><ins class="carve-diff"> and </ins><ins class="carve-diff">[^n]</ins>' +
      '<ins class="carve-diff">.</ins></p>')
  })
  it.each<[Profile, string]>([
    ['comment', '# H[^n]\n\nP[^n].\n\n[^n]: Note\n'],
    ['minimal', '> q[^n]\n\n# T[^n]\n\n[^n]: Note\n'],
    ['minimal', '# H[^n]\n\n[^n]: Note[^m]\n\nP[^m]\n\n[^m]: Inner\n'],
    ['article', '# H[^n]\n\nP[^n].\n\n[^n]: Note\n'],
  ])('writes the notes and backlinks render() writes under %s', (profile, after) => {
    const count = (html: string, pattern: RegExp): number => (html.match(pattern) ?? []).length
    const diff = renderDiff(parse('x\n'), parse(after), { profile })
    const live = diff.replace(/<del class="carve-diff">[\s\S]*?<\/del>/g, '')
    const rendered = render(parse(after), { profile })
    expect(count(live, /doc-endnotes/g)).toBe(count(rendered, /doc-endnotes/g))
    expect(count(live, /doc-backlink/g)).toBe(count(rendered, /doc-backlink/g))
  })
})

describe('renderDiff: a raw input in an ordinary item is content, not a checkbox (#6461)', () => {
  const raw = '`<input>`{=html}'
  const live = (html: string): string => html.replace(/<del class="carve-diff">[\s\S]*?<\/del>/g, '')
  it.each<[string, string]>([
    [`- old ${raw} tail\n`, `- new ${raw} tail\n`],
    [`- ${raw} old\n`, `- ${raw} new\n`],
    [`- ${raw} old\n\n  para\n`, `- ${raw} new\n\n  para\n`],
    ['- a\n', `- a\n- ${raw} b\n`],
    ['- a\n', `- a\n- ${raw} b\n\n  para\n`],
    [`- ${raw}\n`, `- ${raw}\n  - x\n`],
    [`- [ ] ${raw} old\n`, `- [ ] ${raw} new\n`],
    [`:: t\n: ${raw} a\n`, `:: t\n: ${raw} a\n\n  para\n`],
  ])('writes each input render() writes: %j to %j', (before, after) => {
    const diff = renderDiff(parse(before), parse(after), { rawHtml: true })
    const count = (html: string): number => (html.match(/<input\b/g) ?? []).length
    expect(count(live(diff))).toBe(count(render(parse(after), { rawHtml: true })))
  })
  it('marks only the changed text around an equal raw input', () => {
    expect(renderDiff(parse(`- old ${raw} tail\n`), parse(`- new ${raw} tail\n`), { rawHtml: true }))
      .toBe('<ul>\n  <li><del class="carve-diff">old</del><ins class="carve-diff">new</ins> <input> tail</li>\n</ul>')
  })
})

describe('renderDiff of the rows and bodies of a table (C2-H-220)', () => {
  const bodies = (...rows: string[]): string => `{body-rows="${rows.map(() => 1).join(',')}"}\n${rows.map((row) => `| ${row} |\n`).join('')}`
  const body = (...rows: string[]): string => `  <tbody>\n${rows.map((cells) => `    <tr>${cells}</tr>\n`).join('')}  </tbody>\n`
  const table = (...groups: string[]): string => `<table>\n${groups.join('')}</table>`
  const del = (html: string): string => `<del class="carve-diff">${html}</del>`
  const ins = (html: string): string => `<ins class="carve-diff">${html}</ins>`
  const diff = (before: string, after: string): string => renderDiff(parse(before), parse(after), { rawHtml: true })

  it.each([
    ['a row under a combined span', '| North | < |\n| Oslo | Bergen |\n', '| North | < |\n| ^ | < |\n',
      table(body(`<td colspan="2">${del('North')}</td><td rowspan="2" colspan="2">${ins('North')}</td>`,
        `<td>${del('Oslo')}</td><td>${del('Bergen')}</td>`))],
    ['a row of one column under a span', '| North |\n| Oslo |\n', '| North |\n| ^ |\n',
      table(body(`<td>${del('North')}</td><td rowspan="2">${ins('North')}</td>`, `<td>${del('Oslo')}</td>`))],
    ['a cell in the second body', bodies('a', 'b'), bodies('a', 'c'),
      table(body('<td>a</td>'), body(`<td>${del('b')}${ins('c')}</td>`))],
    ['an added body', bodies('a', 'c'), bodies('a', 'b', 'c'),
      table(body('<td>a</td>'), body(`<td>${ins('b')}</td>`), body('<td>c</td>'))],
    ['a removed body', bodies('a', 'b', 'c'), bodies('b', 'c'),
      table(body(`<td>${del('a')}</td>`), body('<td>b</td>'), body('<td>c</td>'))],
    ['a moved body', bodies('a', 'b'), bodies('b', 'a'),
      table(body(`<td>${ins('b')}</td>`), body('<td>a</td>'), body(`<td>${del('b')}</td>`))],
    ['head, body and foot', '{header-rows=1 body-rows="1,1"}\n| h |\n| a |\n| b |\n', '{body-rows="1,1" footer-rows=1}\n| a |\n| c |\n| f |\n',
      table(`  <thead>\n    <tr><td>${del('h')}</td></tr>\n  </thead>\n`, body('<td>a</td>'), body(`<td>${del('b')}${ins('c')}</td>`),
        `  <tfoot>\n    <tr><td>${ins('f')}</td></tr>\n  </tfoot>\n`)],
    ['a cell beside raw table tags', '| a `</td><td>`{=html} | b |\n', '| a `</td><td>`{=html} | c |\n',
      table(body(`<td>a </td><td></td><td>${del('b')}${ins('c')}</td>`))],
  ])('marks %s', (_name, before, after, html) => {
    expect(diff(before, after)).toBe(html)
  })

  const tree = (columns: number, ...groups: object[]): ReturnType<typeof decodeTree> => decodeTree(JSON.stringify({ type: 'document',
    astVersion: '3.0', children: [{ type: 'table', columns: Array(columns).fill({ type: 'table_column' }), children: groups }] }))
  const row = (...cells: (string | object)[]): object => ({ type: 'table_row', children: cells.map((cell) => ({ type: 'table_cell', header: false,
    ...(typeof cell === 'string' ? { children: [{ type: 'cell_paragraph', children: [{ type: 'text', value: cell }] }] } : cell) })) })
  const comment = { type: 'comment', form: 'line', value: 'hidden' }

  it('writes no line for a comment in or between the groups', () => {
    const group = (...children: object[]): object => ({ type: 'table_body', children })
    expect(renderDiff(tree(1, comment, group(row('a')), group(row('b'), comment)), tree(1, group(row('a')), comment, group(row('c')))))
      .toBe(table(body('<td>a</td>'), body(`<td>${del('b')}${ins('c')}</td>`)))
  })

  it('keeps one row for two rows with another number of cells', () => {
    const wide = { colspan: 2, children: [{ type: 'cell_paragraph', children: [{ type: 'text', value: 'ab' }] }] }
    expect(renderDiff(tree(2, { type: 'table_body', children: [row(wide)] }), tree(2, { type: 'table_body', children: [row('a', 'b')] })))
      .toBe(table(body(`<td colspan="2">${del('ab')}</td><td>${ins('a')}</td><td>${ins('b')}</td>`)))
  })

  const cellOf = (...children: object[]): object => ({ type: 'table_body', children: [row({ children }, 'x')] })
  const edited = (group: object): object => JSON.parse(JSON.stringify(group).replace('"value":"x"', '"value":"y"')) as object

  it('keeps the paragraph element of a cell in a supplied tree', () => {
    const cell = (value: string): object => cellOf({ type: 'paragraph', attrs: { id: 'p' }, children: [{ type: 'text', value }] })
    expect(renderDiff(tree(2, cell('b')), tree(2, cell('c'))))
      .toBe(table(body(`<td><p id="p">${del('b')}${ins('c')}</p></td><td>x</td>`)))
  })

  it('replaces the table where raw HTML of a block hides the cells', () => {
    const value = '<span title="</td><td>">a</span>'
    const group = cellOf({ type: 'raw_block', format: 'html', value })
    const html = renderDiff(tree(2, group), tree(2, edited(group)), { rawHtml: true })
    expect(html).toContain(value)
    expect(html).toMatch(/^<del class="carve-diff">\n {2}<table>[^]*<\/table>\n<\/del>\n<ins class="carve-diff">\n {2}<table>[^]*<\/ins>$/)
  })

  it('does not take the paragraph of a renderer for that of the cell', () => {
    const before = (value: string): ReturnType<typeof decodeTree> => {
      const document = tree(1, { type: 'table_body', children: [row({ children: [{ type: 'cell_paragraph',
        children: [{ type: 'text', value: 'B' }, { type: 'text', value }] }] })] })
      return decodeTree(JSON.stringify({ ...document, extensions: [{ name: 'ex.badge', version: '1', required: false, slots: [] }] })
        .replace('{"type":"text","value":"B"}', '{"type":"inline_extension","name":"ex.badge","version":"1","children":[],"fallback":[]}'))
    }
    const options = { renderers: { 'ex.badge': { version: '1', render: () => element('p', [], [text('B')]) } } }
    expect(renderDiff(before('b'), before('c'), options)).toBe(table(body(`<td><p>B</p>${del('b')}${ins('c')}</td>`)))
  })

  it('leaves a table alone whose only change is hidden, beside raw HTML with cell tags', () => {
    const group = cellOf({ type: 'raw_block', format: 'html', value: '<span title="</td><td>">a</span>' })
    const next = tree(2, group, { ...comment, value: 'other' })
    expect(renderDiff(tree(2, group, comment), next, { rawHtml: true })).toBe(render(next, { rawHtml: true }))
  })

  it('keeps the paragraph of an include in a caption', () => {
    const captioned = (cell: string): ReturnType<typeof decodeTree> => {
      const document = JSON.parse(JSON.stringify(tree(1, { type: 'table_body', children: [row(cell)] }))) as { children: object[] }
      const include = { type: 'include', path: 'f', file: 'f',
        children: [{ type: 'paragraph', attrs: { id: 'z' }, children: [{ type: 'text', value: 'in' }] }] }
      document.children[0] = { ...document.children[0], caption: { type: 'caption', children: [include] } }
      return decodeTree(JSON.stringify(document))
    }
    expect(renderDiff(captioned('a'), captioned('b'))).toContain('<p id="z">in</p>')
  })

  it('compares the written blocks of a caption', () => {
    const captioned = (word: string, value: string): ReturnType<typeof decodeTree> => decodeTree(JSON.stringify({ type: 'document',
      astVersion: '3.0', children: [{ type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [row('a')] }],
        caption: { type: 'caption', children: [{ type: 'paragraph', children: [{ type: 'text', value: word }] }, { ...comment, value }] } }] }))
    expect(renderDiff(captioned('b', 'x'), captioned('b', 'y'))).toBe(table('  <caption>b</caption>\n', body('<td>a</td>')))
    expect(renderDiff(captioned('b', 'x'), captioned('c', 'x')))
      .toBe(table(`  <caption>${del('b')}${ins('c')}</caption>\n`, body('<td>a</td>')))
  })

  it('renders the table a fixed number of times', () => {
    let calls = 0
    const options = { social: { resolveMention: () => { calls++; return null } } }
    const count = (rows: number): number => {
      calls = 0
      const source = bodies('@bob', ...Array<string>(rows).fill('a'), 'b')
      renderDiff(parse(source), parse(source.replace('| b |', '| c |')), options)
      return calls
    }
    expect(count(2)).toBeGreaterThan(0)
    expect(count(40)).toBe(count(2))
  })
})
