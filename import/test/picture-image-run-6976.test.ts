import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const image = (src: string, alt: string): unknown => ({ type: 'paragraph', role: 'image', children: [{ type: 'image', src, alt }] })

function read(html: string): { children: unknown[], source: string, codes: string[] } {
  const result = importDocument(html, { from: 'html' })
  return { children: result.document.children, source: result.source, codes: result.diagnostics.map((entry) => entry.code) }
}

describe('carve#6976: a <picture> stands as its <img> in the image-run test of Exception C2-M-013', () => {
  it('CC-2523: a <p> holding one <picture> is an image paragraph', () => {
    const result = read('<p><picture><source srcset="a.webp"><img src="a.png" alt="A"></picture></p>')
    expect(result.children).toEqual([image('a.png', 'A')])
    expect(result.source).toBe('![A](a.png)\n')
  })

  it('CC-2524: a bare <picture> around one <img> and a <source> is an image paragraph', () => {
    const result = read('<picture><source srcset="b.webp"><img src="b.png" alt="B"></picture>')
    expect(result.children).toEqual([image('b.png', 'B')])
    expect(result.source).toBe('![B](b.png)\n')
    expect(result.codes).toEqual(['import-element-mapped', 'import-element-dropped'])
  })

  it('CC-2525: two bare <picture> elements give two image paragraphs', () => {
    const result = read('<picture><img src="a.png" alt="A"></picture>\n<picture><img src="b.png" alt="B"></picture>')
    expect(result.children).toEqual([image('a.png', 'A'), image('b.png', 'B')])
    expect(result.source).toBe('![A](a.png)\n\n![B](b.png)\n')
  })

  it('CC-2526: a bare <picture> with text in its run stays in one ordinary paragraph', () => {
    const result = read('<picture><img src="a.png" alt="A"></picture> b')
    expect(result.children).toEqual([
      { type: 'paragraph', children: [{ type: 'image', src: 'a.png', alt: 'A' }, { type: 'text', value: ' b' }] },
    ])
    expect(result.source).toBe('![A](a.png) b\n')
  })
})
