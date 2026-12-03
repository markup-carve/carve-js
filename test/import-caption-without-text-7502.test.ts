// carve#7502: a caption whose blocks hold no text is left out; a bare `^` line would read back as text (C2-B-146).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { parse } from '../src/api.ts'
import type { Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/write.ts'

const HOSTS: [string, (caption: string) => string, string][] = [
  ['an image', (caption) => `<figure><img src="i.png" alt="x"><figcaption>${caption}</figcaption></figure>`, '![x](i.png)\n'],
  ['a table', (caption) => `<table><caption>${caption}</caption><tr><td>x</td></tr></table>`, '| x |\n'],
  ['a code block', (caption) => `<figure><pre>x</pre><figcaption>${caption}</figcaption></figure>`, '```\nx\n```\n'],
  ['a quote', (caption) => `<figure><blockquote>x</blockquote><figcaption>${caption}</figcaption></figure>`, '> x\n'],
]

const CAPTIONS = ['', ' \n ', '<p></p>', '<!-- c -->', '<hr>', '<!-- c --><hr>', '<hr><hr>', '<div><hr></div>', '<ul><li><hr></li></ul>', '<pre></pre>']

describe('carve#7502: a caption without text', () => {
  it.each(HOSTS)('is left out below %s', (_name, html, source) => {
    for (const caption of CAPTIONS) {
      const written = importDocument(html(caption), { from: 'html' })
      expect(written.source, caption).toBe(source)
      const losses = written.diagnostics.filter((entry) => entry.code === 'structure-unspellable').map((entry) => entry.path ?? '')
      expect(losses[0], caption).toBe('/children/0/caption')
      expect(losses.every((path) => path.startsWith('/children/0/caption')), caption).toBe(true)
    }
  })

  it.each(HOSTS)('keeps an image as the caption of %s', (_name, html, source) => {
    expect(importDocument(html('<img src="j.png" alt="y">'), { from: 'html' }).source).toBe(`${source}^ ![y](j.png)\n`)
  })
})

const text = (value: string): Inline => ({ type: 'text', value })

describe('carve#7502: a caption of a supplied tree that is written as nothing', () => {
  it.each<[string, Inline[], string[]]>([
    ['a space', [text(' ')], []],
    ['an empty text', [text('')], []],
    ['a soft break', [text(' '), { type: 'soft_break' }, text('\t')], []],
    ['empty strong text', [{ type: 'strong', children: [] }], ['/children/0']],
    ['blank small caps', [text(' '), { type: 'small_caps', children: [text(' ')] }], ['/children/1']],
  ])('%s', (_name, children, lost) => {
    for (const source of ['![x](i.png)\n', '| x |\n', '```\nx\n```\n%% c\n', '> x\n']) {
      const document = parse(source)
      const caption = { type: 'caption', children: [{ type: 'paragraph', children }] }
      Object.assign(document.children[0]!, { caption })
      const before = structuredClone(document)
      const written = writeWithDiagnostics(document)
      expect(document).toEqual(before)
      expect(written.source).toBe(source)
      expect(written.diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
        'structure-unspellable /children/0/caption',
        ...lost.map((path) => `structure-unspellable /children/0/caption/children/0${path}`),
      ])
    }
  })
})
