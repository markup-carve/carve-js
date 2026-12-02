import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve#7343: image paragraphs through transparent inline content', () => {
  it('imports a list image held by an href-less anchor without loss', () => {
    const result = importDocument('<ul><li><a><img src="i.png" alt="a"></a></li></ul>', { from: 'html' })
    expect(result.source).toBe('- ![a](i.png)\n')
    expect(result.document.children[0]).toMatchObject({ type: 'list', children: [
      { type: 'list_item', children: [{ type: 'paragraph', role: 'image', children: [
        { type: 'image', src: 'i.png', alt: 'a' },
      ] }] },
    ] })
    expect(result.diagnostics).toEqual([])
  })

  it.each([
    ['ordered list', '<ol><li><a><img src="i.png" alt="a"></a></li></ol>', '. ![a](i.png)\n'],
    ['quote', '<blockquote><a><img src="i.png" alt="a"></a></blockquote>', '> ![a](i.png)\n'],
    ['paragraph', '<p><a><img src="i.png" alt="a"></a></p>', '![a](i.png)\n'],
    ['block sibling', '<ul><li><a><img src="i.png" alt="a"></a><p>tail</p></li></ul>',
      '- ![a](i.png)\n\n  tail\n'],
  ])('keeps the image role in a %s', (_name, input, source) => {
    const result = importDocument(input, { from: 'html' })
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
  })

  it('keeps anchor attributes as a span instead of promoting its child image', () => {
    const result = importDocument('<ul><li><a class="x"><img src="i.png" alt="a"></a></li></ul>', { from: 'html' })
    expect(result.source).toBe('- [![a](i.png)]{.x}\n')
    expect(result.diagnostics).toEqual([])
  })
})
