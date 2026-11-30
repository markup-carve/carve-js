import { describe, expect, it } from 'vitest'
import { parse, render, renderWithDiagnostics } from '../src/api.ts'
import { importDocument } from '../import/src/index.ts'
import { toMarkdown, toPlainText } from '../public/export.ts'
import { writeWithDiagnostics } from '../public/index.ts'
import { type DocumentNode } from '../src/ast.ts'

const md = (source: string): string => toMarkdown(parse(source)).output

describe('released export and rendering behavior, batch three', () => {
  // Port of 0.1.14 tests/a_markdown_deletion_is_not_a_strike.rs.
  it('writes a deletion with GFM spelling that imports as a deletion (carve#7097)', () => {
    expect(md('delete {-del-} here\n')).toBe('delete ~~del~~ here\n')
    expect(importDocument(md('delete {-del-} here\n'), { from: 'gfm' }).source).toBe('delete {-del-} here\n')
    expect(md('foo{-!bar-}baz\n')).toBe('foo<del class="critic-delete">!bar</del>baz\n')
    expect(md('{-foo-}{-bar-}\n')).toBe('<del class="critic-delete">foo</del><del class="critic-delete">bar</del>\n')
    expect(md('a{- b -}c\n')).toBe('a<del class="critic-delete"> b </del>c\n')
    const empty: DocumentNode = { type: 'document', astVersion: '2.0', children: [
      { type: 'paragraph', children: [{ type: 'text', value: 'a' }, { type: 'delete', children: [] }, { type: 'text', value: 'b' }] },
    ] }
    expect(toMarkdown(empty).output).toBe('a<del class="critic-delete"></del>b\n')
    const joined: DocumentNode = { type: 'document', astVersion: '2.0', children: [
      { type: 'paragraph', children: [
        { type: 'strike', children: [{ type: 'text', value: 'foo' }] },
        { type: 'span', children: [] },
        { type: 'delete', children: [{ type: 'text', value: 'bar' }] },
      ] },
    ] }
    expect(toMarkdown(joined).output).toBe('~~foo~~<del class="critic-delete">bar</del>\n')
    expect(render(importDocument(toMarkdown(joined).output, { from: 'gfm' }).source))
      .toBe('<p><del>foo</del><del class="critic-delete">bar</del></p>')
    for (let index = 0; index < 100; index++) {
      for (let shift = 0; shift < 5; shift++) {
        const source = `before${index} {-word${shift}-} after\n`
        expect(md(source), source).toBe(`before${index} ~~word${shift}~~ after\n`)
      }
    }
  })

  // Port of 0.1.14 tests/markdown_blank_below_a_nested_list_before_an_image.rs.
  it('omits a redundant blank before a heading after a nested list (carve#7074)', () => {
    const source = '- - text\n\n  # h\n\n- c\n'
    const output = md(source)
    expect(output).toBe('- - text\n  # h\n\n- c\n')
    expect(render(importDocument(output, { from: 'gfm' }).source)).toBe(render(source))
    for (let index = 0; index < 100; index++) {
      for (let level = 1; level <= 5; level++) {
        const source = `- - text${index}\n\n  ${'#'.repeat(level)} h${index}\n\n- c\n`
        expect(md(source), source).toBe(`- - text${index}\n  ${'#'.repeat(level)} h${index}\n\n- c\n`)
      }
    }
  })

  // Port of 0.1.14 tests/markdown_underscore_escapes.rs.
  it('leaves unpaired literal underscores bare and escapes paired ones (carve#7072)', () => {
    expect(md('trailing_\n')).toBe('trailing_\n')
    expect(md('_leading\n')).toBe('_leading\n')
    expect(md('_paired_\n')).toBe('\\_paired\\_\n')
    const split = '_foo[bar]{}baz_\n'
    expect(md(split)).toBe('\\_foobarbaz\\_\n')
    expect(render(importDocument(md(split), { from: 'gfm' }).source)).toBe('<p>_foobarbaz_</p>')
    const generated: DocumentNode = { type: 'document', astVersion: '2.0', children: [
      { type: 'paragraph', children: [
        { type: 'text', value: '_foo' }, { type: 'mention', kind: 'user', target: 'user', label: 'bar_' },
      ] },
    ] }
    expect(toMarkdown(generated).output).toBe('\\_foobar\\_\n')
    const afterCode: DocumentNode = { type: 'document', astVersion: '2.0', children: [
      { type: 'paragraph', children: [
        { type: 'code', value: 'a' }, { type: 'text', value: '_foo' }, { type: 'text', value: 'bar_' },
      ] },
    ] }
    expect(toMarkdown(afterCode).output).toBe('`a`\\_foobar\\_\n')
    const ruby: DocumentNode = { type: 'document', astVersion: '2.0', children: [
      { type: 'paragraph', children: [
        { type: 'text', value: '_a' }, { type: 'text', value: 'b_ ' },
        { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [
          { type: 'text', value: '_foo' }, { type: 'text', value: 'bar_' },
        ], annotation: [{ type: 'text', value: 'x' }] }] },
      ] },
    ] }
    expect(toMarkdown(ruby).output).toContain('<ruby>\\_foobar\\_<rp>')
    // carve#7179: escaped raw HTML is written bare, so its underscores pair with literal ones.
    expect(md('_foo `bar_`{=html}\n')).toBe('\\_foo bar_\n')
    expect(md('`_foo`{=html} bar_\n')).toBe('_foo bar\\_\n')
    expect(md('_foo `bar_`{=latex}\n')).toBe('_foo\n')
    for (let index = 0; index < 100; index++) {
      for (let shift = 0; shift < 5; shift++) {
        const word = `word${index}x${shift}`
        expect(md(`${word}_\n`)).toBe(`${word}_\n`)
        expect(md(`_${word}\n`)).toBe(`_${word}\n`)
      }
    }
  })

  // Port of 0.1.18 tests/TestCase/Transform/TableIncludeSelectionTest.php.
  it('writes an expanded include caption once (carve#7069)', () => {
    const tableTree = parse('|= Name |= Price |\n| A | 1 |\n^ Plans\n')
    const table = tableTree.children[0]
    if (table?.type !== 'table' || table.caption === undefined) throw new Error('expected captioned table')
    const tree: DocumentNode = { type: 'document', astVersion: '2.0', children: [
      { type: 'include', path: 'data.csv', file: 'data.csv', options: { code: 'csv' }, children: [table], caption: table.caption },
    ] }
    expect(toMarkdown(tree).output).toBe('| Name | Price |\n| --- | --- |\n| A | 1 |\n\nPlans\n')
    expect(toPlainText(tree).output).toBe('Name | Price\nA | 1\nPlans\n')
    const caption = table.caption.children[0]
    if (caption?.type !== 'paragraph' || caption.children[0]?.type !== 'text') throw new Error('expected caption text')
    for (let index = 0; index < 100; index++) {
      for (let shift = 0; shift < 5; shift++) {
        const label = `Plan${index}x${shift}`
        caption.children[0].value = label
        expect(toMarkdown(tree).output.split(label)).toHaveLength(2)
        expect(toPlainText(tree).output.split(label)).toHaveLength(2)
      }
    }
  })

  // Port of carve-grammars v0.1.24 tests/interchange-nodes-test.js.
  it('drops attributes of unspellable interchange wrappers (carve#7083)', () => {
    const tree: DocumentNode = { type: 'document', astVersion: '2.0', children: [{ type: 'paragraph', children: [
      { type: 'small_caps', attrs: { id: 'agency', classes: ['org'] }, children: [{ type: 'text', value: 'nasa' }] },
    ] }] }
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe('nasa\n')
    expect(written.diagnostics).toMatchObject([{ code: 'structure-unspellable', path: '/children/0/children/0' }])
    const small = tree.children[0]?.type === 'paragraph' ? tree.children[0].children[0] : undefined
    if (small?.type !== 'small_caps' || small.children[0]?.type !== 'text') throw new Error('expected small caps')
    for (let index = 0; index < 100; index++) {
      for (let shift = 0; shift < 5; shift++) {
        small.children[0].value = `name${index}x${shift}`
        small.attrs = { id: `id${index}`, classes: [`class${shift}`] }
        expect(writeWithDiagnostics(tree).source).toBe(`${small.children[0].value}\n`)
      }
    }

    const ruby: DocumentNode = { type: 'document', astVersion: '2.0', children: [{ type: 'paragraph', children: [
      { type: 'ruby', attrs: { classes: ['furigana'] }, pairs: [{ type: 'ruby_pair', base: [{ type: 'text', value: 'a' }],
        annotation: [{ type: 'text', value: 'b' }] }] },
    ] }] }
    expect(writeWithDiagnostics(ruby).source).toBe('a(b)\n')
  })

  // Port of 0.1.17 test/a-quote-framing-counts-visible-children.test.ts.
  it('uses compact quote framing after a dropped raw block (carve-js#5855)', () => {
    const source = '> ```=latex\n> \\x\n> ```\n> y\n'
    expect(render(source)).toBe('<blockquote><p>y</p></blockquote>')
    expect(renderWithDiagnostics(source).diagnostics.map((entry) => entry.code)).toContain('raw-format-dropped')
    const list = '- y\n  ```=latex\n  x\n  ```\n'
    expect(renderWithDiagnostics(list).diagnostics.map((entry) => entry.code)).toContain('raw-format-dropped')
    const included: DocumentNode = { type: 'document', astVersion: '2.0', children: [{ type: 'block_quote', children: [
      { type: 'include', path: 'x.crv', file: 'x.crv', children: [
        { type: 'raw_block', format: 'latex', value: 'x' },
        { type: 'paragraph', children: [{ type: 'text', value: 'y' }] },
      ] },
    ] }] }
    expect(renderWithDiagnostics(included).html).toBe('<blockquote><p>y</p></blockquote>')
    expect(renderWithDiagnostics(included).diagnostics.map((entry) => entry.code)).toContain('raw-format-dropped')
    for (const format of ['latex', 'svg', 'css', 'json', 'other']) {
      for (let index = 0; index < 100; index++) {
        const source = `> \`\`\`=${format}\n> raw${index}\n> \`\`\`\n> y${index}\n`
        expect(render(source), source).toBe(`<blockquote><p>y${index}</p></blockquote>`)
      }
    }
  })
})
