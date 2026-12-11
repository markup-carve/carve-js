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

  it('locates 648 head children across prefixes, spacing, content and body siblings', () => {
    const tags = ['title', 'style', 'template', 'noframes']
    const prefixes = ['<html>', '<html lang=en>', '<!doctype html><html>']
    const gaps = ['', ' ', '\t']
    const contents = ['x', 'é', 'x\ny']
    const siblings = ['', '<p>x</p>', '<div>x</div>', '<body><p>x</p></body>', '<section>x</section>', '<h2>x</h2>']
    let checked = 0
    for (const tag of tags) for (const prefix of prefixes) for (const gap of gaps) {
      for (const body of contents) for (const sibling of siblings) {
        const input = `${prefix}${gap}<${tag}>${body}</${tag}>${sibling}`
        const startOffset = Buffer.byteLength(`${prefix}${gap}`)
        const endOffset = Buffer.byteLength(sibling === '' ? input : input.slice(0, input.indexOf(sibling)))
        expect(headRange(input), input).toEqual({ startOffset, endOffset })
        checked++
      }
    }
    expect(checked).toBe(648)
  })
})
