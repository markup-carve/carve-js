// C2-H-141: the language of a reference wins over that of its definition, in either spelling (carve#8749).
import { expect, it } from 'vitest'
import { index } from '../public/extensions.ts'
import { importDocument } from '../public/import.ts'
import { render, renderWithDiagnostics } from '../src/index.ts'

const definition = '\n\n[l]: /u {:en}'

it.each([
  ['a link', `[a][l]{lang=fr}${definition}`, '<p><a href="/u" lang="fr">a</a></p>'],
  ['a collapsed link', `[l][]{lang=fr}${definition}`, '<p><a href="/u" lang="fr">l</a></p>'],
  ['a key in another case', `[a][l]{LANG=fr}${definition}`, '<p><a href="/u" LANG="fr">a</a></p>'],
  ['an empty key', `[a][l]{lang}${definition}`, '<p><a href="/u" lang="">a</a></p>'],
  ['an image', `x ![a][l]{lang=fr}${definition}`, '<p>x <img src="/u" alt="a" lang="fr"></p>'],
  ['a block image', `![a][l]{lang=fr}${definition}`, '<img src="/u" alt="a" lang="fr">'],
  ['the paragraph of a block image', `{lang=fr}\n![a][l]${definition}`, '<img src="/u" alt="a" lang="fr">'],
  ['the language part over a key of the definition', '[a][l]{:fr}\n\n[l]: /u {lang=en}', '<p><a href="/u" lang="fr">a</a></p>'],
  ['no language on the reference', `[a][l]{k=1}${definition}`, '<p><a href="/u" lang="en" k="1">a</a></p>'],
  ['one host with both spellings', '[a](/u){:en}{lang=fr}', '<p><a href="/u" lang="en">a</a></p>'],
  ['a block image and its paragraph', '{:en}\n![a](y.png){lang=fr}', '<img src="y.png" alt="a" lang="en">'],
])('writes the language of %s', (_name, source, html) => {
  expect(render(source).trim()).toBe(html)
})

it.each(['[a][l]{lang=fr}', '[a][l]{lang}', '[a][l]{lang=en_US}'])('reads the definition of %s back from a roundtrip render', (reference) => {
  const source = `${reference}${definition}\n`
  const html = render(source, { roundtrip: true })
  const read = importDocument(html, { from: 'html', rawHtml: true })
  expect(read.diagnostics).toEqual([])
  expect(render(read.source, { roundtrip: true })).toBe(html)
  expect(read.source).toContain('{:en}\n[l]: /u')
})

it('keeps a key of the reference that equals the hidden key of its definition', () => {
  const html = render('[a][l]{lang=en_US}\n\n[l]: /u {:en lang=en_US}', { roundtrip: true })
  const { source } = importDocument(html, { from: 'html', rawHtml: true })
  expect(render(source, { roundtrip: true })).toBe(html)
})

it('counts the language that is written in the index budget', () => {
  const value = 'a'.repeat(12_000)
  const { extensions, renderers } = index()
  const links = (reference: string, language: string): number => {
    const source = `:index[[a][l]${reference}]\n\n[l]: /u {:${language}}\n\n${'::: index\n:::\n\n'.repeat(200)}`
    return renderWithDiagnostics(source, { extensions, renderers }).html.split('href="#idx-').length - 1
  }
  expect(links('{lang=fr}', value)).toBe(200)
  expect(links(`{lang=${value}}`, 'en')).toBeLessThan(200)
})
