import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const gfm = (input: string): string => importDocument(input, { from: 'gfm' }).source
const html = (input: string): string => render(gfm(input))
const BOX = '<input type="checkbox"'

describe('0.1 GFM import carryover, batch 6', () => {
  // Port of tests/TestCase/Converter/AMarkdownAutolinkKeepsItsMeaningTest.php in PHP 0.1.18 (carve#7111).
  it('decodes the character references of an angle autolink once', () => {
    expect(gfm('<https://x/?a=&amp;>\n')).toBe('[https://x/?a=&](https://x/?a=&)\n')
    expect(html('<https://x/?a=&amp;>\n')).toBe('<p><a href="https://x/?a=&amp;">https://x/?a=&amp;</a></p>')
    expect(html('<https://x/\\?a=&amp;>\n')).toBe('<p><a href="https://x/\\?a=&amp;">https://x/\\?a=&amp;</a></p>')
    expect(gfm('<https://x/?a=&amp;> <https://x/?a=&>\n')).toBe('[https://x/?a=&](https://x/?a=&) <https://x/?a=&>\n')
    for (let i = 0; i < 500; i++) {
      const url = `https://x${i % 7}.test/p${i}?a=${i}&amp;b=&#${48 + (i % 10)};`
      expect(html(`<${url}>\n`)).toBe(`<p><a href="https://x${i % 7}.test/p${i}?a=${i}&amp;b=${i % 10}">` +
        `https://x${i % 7}.test/p${i}?a=${i}&amp;b=${i % 10}</a></p>`)
    }
  })

  // Port of tests/a_raw_span_ending_a_line_in_whitespace_is_degraded.rs in Rust 0.1.14 and
  // test/a-raw-span-ending-a-line-in-whitespace-is-degraded.test.ts in JS 0.1.17 (carve#7088).
  it('trims a raw span at a line end and reports the loss', () => {
    const rows = (input: string, strictLosses = false) => importDocument(input, { from: 'gfm', strictLosses })
      .diagnostics.filter(row => row.code === 'raw-span-whitespace-trimmed')
    expect(gfm('<a href="foo  \nbar">\n')).toBe('`<a href="foo\nbar">`{=html}\n')
    expect(render(gfm('<a href="foo  \nbar">\n'), { rawHtml: true })).toBe('<p><a href="foo\nbar"></p>')
    expect(rows('intro\n\n<a href="foo  \nbar">\n')).toEqual([{
      code: 'raw-span-whitespace-trimmed', severity: 'warning', channel: 'render-loss',
      message: 'A raw span ends a content line in whitespace, which Carve drops; the whitespace did not reach the converted source',
      foreignType: 'htmlText', sourceLine: 3, fidelity: 'degraded', confidence: 'exact' }])
    expect(rows('<a href="foo\t\nbar">\n').map(row => row.fidelity)).toEqual(['degraded'])
    expect(rows('[a]: /x\n\n<a href="foo  \nbar">\n').map(row => row.sourceLine)).toEqual([3])
    expect(rows('x <a href="foo  bar"> y\n')).toEqual([])
    expect(rows('x <a href="foo">\n')).toEqual([])
    expect(rows('<a href="foo  \nbar">\n', true).map(row => row.severity)).toEqual(['error'])
    for (let i = 0; i < 500; i++) {
      const pad = ' '.repeat(1 + (i % 3)) + (i % 2 === 0 ? '' : '\t')
      const lead = '> '.repeat(i % 3)
      const input = `${lead}w${i} <a title="t${i}${pad}\n${lead}u${i}">\n`
      expect(gfm(input)).toBe(`${lead}w${i} \`<a title="t${i}\n${lead}u${i}">\`{=html}\n`)
      expect(rows(input).map(row => row.sourceLine)).toEqual([1])
    }
  })

  // Port of tests/a_task_box_is_read_only_where_the_extension_reaches.rs in Rust 0.1.14 (carve#7080, carve-js#5843),
  // with the container scope ruled out by carve-js#6112: a box is read on a list item in any container.
  it('reads a task box on a list item in any container', () => {
    const text = (input: string, source: string, item: string) => {
      expect(gfm(input)).toBe(source)
      expect(html(input)).not.toContain(BOX)
      expect(html(input)).toContain(item)
    }
    const box = (input: string, source: string) => {
      expect(gfm(input)).toBe(source)
      expect(html(input)).toContain(`${BOX}`)
    }
    box('> - [ ] foo\n', '> - [ ] foo\n')
    box('> - [x] foo\n', '> - [x] foo\n')
    box('- - [ ] foo\n', '- - [ ] foo\n')
    box('- - [x] foo\n', '- - [x] foo\n')
    box('> - a\n>   - [ ] foo\n', '> - a\n>   - [ ] foo\n')
    box('1. - [ ] foo\n', '. - [ ] foo\n')
    box('> 1. [x] foo\n', '> . [x] foo\n')
    box('- > - [x] foo\n', '- > - [x] foo\n')
    box('-\n  [x] foo\n', '- [x] foo\n')
    text('- [ ]\n', '- [ ]\n', '<li>[ ]</li>')
    text('- [ ]\n  foo\n', '- [ ]\n  foo\n', '<li>[ ]\nfoo</li>')
    text('> - [ ]\n>   foo\n', '> - [ ]\n>   foo\n', '<li>[ ]\nfoo</li>')
    text('- [\t] foo\n', '- [\t] foo\n', '<li>[\t] foo</li>')
    text('> - [\t] foo\n', '> - [\t] foo\n', '<li>[\t] foo</li>')
    text('> - foo\n', '> - foo\n', '<li>foo</li>')
    text('> - a [ ] b\n', '> - a [ ] b\n', '<li>a [ ] b</li>')
    expect(html('- [\t] foo\n')).toBe('<ul>\n  <li>[\t] foo</li>\n</ul>')
    expect(html('> - [x] foo\n')).toBe('<blockquote>\n  <ul class="task-list">\n    <li data-task-state="x" class="task" ' +
      'style="list-style: none"><input type="checkbox" checked disabled aria-label="foo"> foo</li>\n  </ul>\n</blockquote>')
    const leads = ['> - ', '> > - ', '- - ', '1. - ', '- - - ', '- > - ', '* + ', '>  - ', '> 1. ', '- > 1) ', '- ']
    for (let i = 0; i < 550; i++) {
      const lead = leads[i % leads.length]!
      const state = [' ', 'x', 'X'][i % 3]!
      expect(html(`${lead}[${state}] w${i}\n`)).toContain(`${BOX}${state === ' ' ? '' : ' checked'} disabled aria-label="w${i}">`)
      expect(html(`${lead}[${state}]\tw${i}\n`)).toContain(BOX)
      expect(html(`${lead}[${state}]w${i}\n`)).not.toContain(BOX)
      expect(html(`${lead}[\t] w${i}\n`)).not.toContain(BOX)
    }
  })

  // Port of tests/a_markdown_line_keeps_a_trailing_form_feed.rs in Rust 0.1.14 (carve#7076).
  it('keeps a trailing form feed', () => {
    expect(gfm('a\f\n')).toBe('a\f\n')
    expect(gfm('- a\f\n- b\f\n')).toBe('- a\f\n- b\f\n')
    expect(gfm('> a\f\n')).toBe('> a\f\n')
    expect(html('a\f\n')).toBe('<p>a\f</p>')
    for (let i = 0; i < 500; i++) {
      const lead = ['', '> ', '- ', '> - ', '1. '][i % 5]!
      const out = ['', '> ', '- ', '> - ', '. '][i % 5]!
      expect(gfm(`${lead}w${i}${'\f'.repeat(1 + (i % 2))}\n`)).toBe(`${out}w${i}${'\f'.repeat(1 + (i % 2))}\n`)
    }
  })

  // Port of tests/a_markdown_link_with_an_empty_destination_is_its_text.rs in Rust 0.1.14 (carve#7071).
  it('keeps an explicit empty link title', () => {
    expect(gfm('[q](<> "")\n')).toBe('[q]( "")\n')
    expect(gfm('> [a](/u\n>"")\n')).toBe('> [a](/u "")\n')
    expect(html('[q](<> "")\n')).toBe('<p><a href="" title="">q</a></p>')
    expect(html('> [a](/u\n>"")\n')).toBe('<blockquote><p><a href="/u" title="">a</a></p></blockquote>')
    for (let i = 0; i < 500; i++) {
      const title = ['""', "''", '()'][i % 3]!
      const image = i % 2 === 0 ? '!' : ''
      expect(gfm(`${image}[w${i}](/u${i} ${title})\n`)).toBe(`${image}[w${i}](/u${i} "")\n`)
    }
  })

  // Port of test/a-markdown-destination-keeps-what-carve-reads-literally.test.ts, provider E6, in JS 0.1.17 (carve-js#5844).
  it('keeps a bare URL through a no-break space in its path', () => {
    expect(gfm('https://x.test/a b\n')).toBe('[https://x.test/a b](https://x.test/a%C2%A0b)\n')
    expect(gfm('see https://x.test/a b. c\n')).toBe('see [https://x.test/a b](https://x.test/a%C2%A0b). c\n')
    expect(gfm('https://x.test/a b\n')).toBe('[https://x.test/a](https://x.test/a) b\n')
    // Where the URL would run on into inline syntax, micromark's end stays.
    expect(gfm('https://x.test/a\u00a0*b*\n')).toBe('[https://x.test/a](https://x.test/a)\u00a0/b/\n')
    for (let i = 0; i < 500; i++) {
      const space = [' ', ' ', '　', ' '][i % 4]!
      const encoded = encodeURIComponent(space)
      const www = i % 2 === 0
      const url = `${www ? 'www.' : 'https://'}x${i}.test/a${space}b${i}`
      const href = `${www ? 'http://www.' : 'https://'}x${i}.test/a${encoded}b${i}`
      expect(gfm(`${url}.\n`)).toBe(`[${url}](${href}).\n`)
    }
  })

  // Port of test/a-markdown-destination-keeps-non-ascii.test.ts in JS 0.1.17 (carve-js#5838).
  it('decodes a numeric reference to a control character as that character', () => {
    expect(gfm('[x](/ö&#127;ü)\n')).toBe('[x](/ö%7Fü)\n')
    expect(gfm('[x](/&#0;)\n')).toBe('[x](/%EF%BF%BD)\n')
    for (let code = 0x7f; code <= 0x9f; code++) {
      expect(gfm(`[x](/a&#${code};b)\n`)).toBe(`[x](/a${encodeURIComponent(String.fromCodePoint(code))}b)\n`)
      expect(gfm(`[x](/a&#x${code.toString(16)};b)\n`)).toBe(`[x](/a${encodeURIComponent(String.fromCodePoint(code))}b)\n`)
    }
  })
})
