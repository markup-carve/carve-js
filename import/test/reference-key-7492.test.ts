import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const read = (html: string) => {
  const { source, diagnostics } = importDocument(html, { from: 'html' })
  return { source, codes: diagnostics.map(({ code }) => code) }
}
const IGNORED = 'import-carrier-ignored'

describe('C2-H-185: a data-carve-ref whose key no label can hold is ignored (carve#7492)', () => {
  it.each(['a %% b', 'a]b', 'a[b', 'a\\\\[b', '[x]'])('imports the link and the image of the key %j inline', (key) => {
    expect(read(`<p><a href="/o" data-carve-ref="${key}">t</a></p>`)).toMatchObject({ source: '[t](/o)\n', codes: [IGNORED] })
    expect(read(`<p><img src="/o" alt="t" data-carve-ref="${key}"></p>`)).toMatchObject({ source: '![t](/o)\n', codes: [IGNORED] })
  })

  it.each(['a%%b', 'a\\[b\\]', '@x', 'a|b'])('keeps the carrier of the key %j', (key) => {
    const { source, codes } = read(`<p><a href="/o" data-carve-ref="${key}">t</a></p>`)
    expect(codes).toEqual([])
    expect(source).toContain(`[${key}]: /o`)
  })

  it('keeps a bracket in a key that finds a heading and needs no definition (C2-H-198)', () => {
    const heading = '<h1 id="a-b">a[b</h1>'
    expect(read(`${heading}<p><a href="#a-b" data-carve-ref="a[b">t</a></p>`)).toMatchObject({
      source: '{#a-b}\n= a[b\n\n[t][a[b]\n', codes: [],
    })
    expect(read(`${heading}<p><a href="#z" data-carve-ref="a[b">t</a></p>`)).toMatchObject({
      source: '{#a-b}\n= a[b\n\n[t](#z)\n', codes: [IGNORED],
    })
  })

  it('keeps a collapsed reference whose text spells the key and finds a heading', () => {
    expect(read('<h1 id="A-b">A [b]</h1><p><a href="#A-b" data-carve-ref="A [b]" data-carve-ref-collapsed>A [b]</a></p>'))
      .toMatchObject({ source: '{#A-b}\n= A [b]\n\n[A [b]][]\n', codes: [] })
    for (const attributes of ['href="#A-b"', 'href="#z"', 'href="/o"']) {
      const html = '<h1 id="A-b">A [b]</h1>' +
        `<p><a ${attributes} data-carve-ref="A [b]" data-carve-ref-collapsed>x</a></p>`
      const source = `{#A-b}\n= A [b]\n\n[x](${attributes.slice(6, -1)})\n`
      expect(read(html)).toMatchObject({ source, codes: [IGNORED] })
    }
  })

  it('reads a collapsed reference without a destination by its text', () => {
    const html = (text: string) => `<h1 id="h">a[b]c</h1><p>x <a data-carve-ref="a[b]c" data-carve-ref-collapsed>${text}</a></p>`
    expect(read(html('a[b]c'))).toMatchObject({ source: '{#h}\n= a[b]c\n\nx [a[b]c][]\n', codes: [] })
    expect(read(html('y'))).toMatchObject({ source: '{#h}\n= a[b]c\n\nx y\n', codes: [IGNORED] })
  })

  it('imports a key with an escaped pipe inline in a cell, where no label holds it', () => {
    const link = '<a href="/o" data-carve-ref="a\\|b">t</a>'
    expect(read(`<table><tr><td>${link}</td></tr></table>`)).toMatchObject({ source: '| [t](/o) |\n', codes: [IGNORED] })
    expect(read(`<p>${link}</p>`)).toMatchObject({ source: '[t][a\\|b]\n\n[a\\|b]: /o\n', codes: [] })
  })

  it('reads an element without a destination as its content when another one takes the definition', () => {
    const link = '<a href="/o" data-carve-ref="a[b">x</a>'
    expect(read(`<p>${link} <a data-carve-ref="a[b">y</a> z</p>`)).toMatchObject({ source: '[x](/o) y z\n', codes: [IGNORED, IGNORED] })
    expect(read(`<p>${link} <a title="T" data-carve-ref="a[b">y</a></p>`).source).toBe('[x](/o) [y]{title=T}\n')
    expect(read(`<p>${link} <a data-carve-ref="a[b"><b>y <img src="javascript:x" alt="q" data-carve-ref="a[b"></b></a></p>`).source)
      .toBe('[x](/o) *y q*\n')
    expect(read(`<p>${link} <img src="javascript:x" alt="q" title="T" longdesc="/d" data-carve-ref="a[b"></p>`).source)
      .toBe(read('<p><a href="/o">x</a> <img src="javascript:x" alt="q" title="T" longdesc="/d"></p>').source)
  })

  it('keeps a collapsed or shortcut image whose alt text is a key with a comment', () => {
    for (const [form, label] of [['collapsed', '[]'], ['shortcut', '']]) {
      const image = `<p>x <img src="/o" alt="a %% b" data-carve-ref="a %% b" data-carve-ref-${form}></p>`
      expect(read(image)).toMatchObject({ source: `x ![a %% b]${label}\n\n[a %% b]: /o\n`, codes: [] })
      expect(read(image.replace('alt="a %% b"', 'alt="t"'))).toMatchObject({ source: 'x ![t](/o)\n', codes: [IGNORED] })
    }
  })

  it('keeps the title, the attributes and the destination of each element', () => {
    expect(read('<p><a href="/o" title="T" class="c" data-carve-ref="a[b" data-carve-ref-collapsed>t</a> ' +
      '<a href="/p" data-carve-ref="a[b" data-carve-ref-shortcut>u</a></p>')).toMatchObject({
      source: '[t](/o "T"){.c} [u](/p)\n', codes: [IGNORED, IGNORED],
    })
  })

  it.each(['a[b', 'a]b'])('reports one element once when a stanza splits it: %j', (key) => {
    const html = `<p>x <a href="/o" data-carve-ref="${key}">t<br>u</a></p>`
    expect(read(`<div class="line-block" data-carve-line-block>${html}</div>`)).toMatchObject({
      source: '::: |\nx [t](/o)\n[u](/o)\n:::\n', codes: [IGNORED],
    })
  })

  it('keeps the link for each key, in a paragraph, a cell and a caption', () => {
    const atoms = ['a', ' ', '[', ']', '\\', '%%', '|', '@', '`', '*']
    const keys = atoms.flatMap(a => atoms.map(b => `k${a}${b}k`))
    for (const key of keys.filter(value => !value.includes('  '))) {
      const link = `<a href="/o" data-carve-ref="${key}">t</a>`
      for (const html of [`<p>${link}</p>`, `<table><tr><td>${link}</td></tr></table>`,
        `<figure><img src="/i" alt="i" data-carve-ref="${key}i"><figcaption>${link}</figcaption></figure>`]) {
        const { source, codes } = read(html)
        expect(codes.filter(code => code !== IGNORED), html).toEqual([])
        const links = render(source).match(/<a href="\/o">t<\/a>/gu)
        expect(links, html).toHaveLength(1)
      }
    }
  })
})

describe('C2-I-077: an unresolved Djot reference whose key no label can hold stays text (carve#7492)', () => {
  it.each([
    // C2-W-088 Stage B leaves the nonopening second bracket bare after the bounded repair.
    ['[t][a %% b]', '\\[t][a \\%% b]\n'],
    ['![t][a %% b]', '!\\[t][a \\%% b]\n'],
    ['[a %% b][] x', '\\[a \\%% b][] x\n'],
    ['![a %% b][] x', '![a %% b][] x\n'],
  ])('%s', (input, source) => {
    expect(importDocument(`${input}\n`, { from: 'djot' }).source).toBe(source)
  })
})
