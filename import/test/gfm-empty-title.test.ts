import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const source = (input: string): string => importDocument(input, { from: 'gfm' }).source

// 0.1.17 markdownToCarve kept an explicit empty title in both shapes.
describe('GFM import keeps an explicit empty title', () => {
  it('when an escaped ampersand in the destination starts no character reference', () => {
    expect(source('[a](a\\&lt;b "")')).toBe('[a](a&lt;b "")\n')
    expect(render(source('[a](a\\&lt;b "")'))).toBe('<p><a href="a&amp;lt;b" title="">a</a></p>')
    expect(source('[a](a\\\\&amp;b "")')).toBe('[a](a\\&b "")\n')
  })

  it('on a reference definition', () => {
    expect(source('[a]\n\n[a]: ab ""')).toBe('[a]\n\n[a]: ab ""\n')
    expect(source("[a][]\n\n[a]: ab ''")).toBe('[a][]\n\n[a]: ab ""\n')
    expect(source('[a]\n\n[a]: ab')).toBe('[a]\n\n[a]: ab\n')
  })
})
