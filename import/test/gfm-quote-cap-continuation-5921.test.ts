import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

describe('carve-js#5921: continuation lines of a GFM quote past the depth cap', () => {
  it('keeps the first 200 marks of every line as quote markers, as 0.1.17 did', () => {
    const input = `${'>'.repeat(203)} x\n${'>'.repeat(203)} y`
    const source = importDocument(input, { from: 'gfm' }).source
    expect(source).toBe(`${'> '.repeat(203)}x\n${'> '.repeat(203)}y\n`)
    const html = render(source)
    expect(html.match(/<blockquote>/gu)).toHaveLength(200)
    expect(html).toContain('<p>&gt; &gt; &gt; x\n&gt; &gt; &gt; y</p>')
  })

  it('continues the quotes with one mark past the cap', () => {
    const input = `${'>'.repeat(201)} x\n${'>'.repeat(201)} y`
    expect(importDocument(input, { from: 'gfm' }).source).toBe(`${'> '.repeat(201)}x\n${'> '.repeat(201)}y\n`)
  })

  it('counts a continuation line under a list between quotes from the line start', () => {
    const input = `> - ${'>'.repeat(200)} x\n>   ${'>'.repeat(200)} y`
    const html = render(importDocument(input, { from: 'gfm' }).source)
    expect(html.match(/<blockquote>/gu)).toHaveLength(198)
    expect(html).toContain('<p>&gt; &gt; &gt; x\n&gt; &gt; &gt; y</p>')
  })
})
