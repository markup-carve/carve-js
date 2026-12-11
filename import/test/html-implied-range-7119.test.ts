import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function headRange(input: string): { startOffset: number, endOffset: number } | undefined {
  const head = importDocument(input, { from: 'html' }).diagnostics.find(entry =>
    entry.code === 'import-element-dropped' && entry.foreignType === 'head')
  return head?.range
}

describe('C2-M-081: parser-inserted element ranges', () => {
  it('starts the implied head at the title token', () => {
    expect(headRange('<html><title onclick=x>')).toEqual({ startOffset: 6, endOffset: 23 })
  })

  it('ends before an explicit ancestor close, even when a sibling follows', () => {
    expect(headRange('<html><title>x</title></html><p>z')).toEqual({ startOffset: 6, endOffset: 22 })
  })

  it('ends before an implied ancestor close and trailing comment', () => {
    expect(headRange('<!doctype html><title>x</title></html><!--tail-->')).toEqual({ startOffset: 15, endOffset: 31 })
  })

  it('ignores a sibling moved later in the tree from earlier source bytes', () => {
    expect(headRange('<html></head> <title>x</title>')).toEqual({ startOffset: 14, endOffset: 30 })
  })

  it('starts an implied html element before foster-parented table text', () => {
    const input = '<!doctype html><table><tr><td>x</td></tr>y</table><html id=x>'
    const html = importDocument(input, { from: 'html' }).diagnostics.find(entry =>
      entry.code === 'import-attribute-dropped' && entry.foreignType === 'html')
    expect(html?.range).toEqual({ startOffset: 15, endOffset: 61 })
  })

  it('covers a late head child after an intervening sibling token', () => {
    expect(headRange('<html><style>a</style></head> <style>b</style>')).toEqual({ startOffset: 6, endOffset: 46 })
  })

  it('keeps 36 explicit ancestor closes before later siblings', () => {
    for (const prefix of ['<html>', '<html lang=en>', '<!doctype html><html>']) {
      for (const tag of ['title', 'style', 'template', 'noframes']) {
        for (const sibling of ['', '<p>z</p>', '<div>z</div>']) {
          const head = `${prefix}<${tag}>x</${tag}>`
          const input = `${head}</html>${sibling}`
          expect(headRange(input), input).toEqual({
            startOffset: Buffer.byteLength(prefix),
            endOffset: Buffer.byteLength(head),
          })
        }
      }
    }
  })

  it('locates 648 head children across prefixes, spacing, content and body siblings', () => {
    const tags = ['title', 'style', 'template', 'noframes']
    const prefixes = ['<html>', '<html lang=en>', '<!doctype html><html>']
    const gaps = ['', ' ', '\t']
    const contents = ['x', 'é', 'x\ny']
    const siblings = ['', '<p>x</p>', '<div>x</div>', '<body><p>x</p></body>', '<section>x</section>', '<h2>x</h2>']
    for (let index = 0; index < 648; index++) {
      const tag = tags[Math.floor(index / 162)]!
      const prefix = prefixes[Math.floor(index / 54) % 3]!
      const gap = gaps[Math.floor(index / 18) % 3]!
      const body = contents[Math.floor(index / 6) % 3]!
      const sibling = siblings[index % 6]!
      const input = `${prefix}${gap}<${tag}>${body}</${tag}>${sibling}`
      const startOffset = Buffer.byteLength(`${prefix}${gap}`)
      const endOffset = Buffer.byteLength(sibling === '' ? input : input.slice(0, input.indexOf(sibling)))
      expect(headRange(input), input).toEqual({ startOffset, endOffset })
    }
  })
})
