import { describe, expect, it } from 'vitest'
import { parse, render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source
const tree = (source: string): string =>
  JSON.stringify(parse(source), (key, value: unknown) => key === 'pos' || key === 'srcByteLength' ? undefined : value)

describe('carve#7129: an HTML block that interrupts a tight list item paragraph', () => {
  it('stays a raw block of the item, as 0.1.17 read it', () => {
    const source = fromGfm('- text\n  <div>\n\nA\n')
    expect(source).toBe('- text\n\n  ```=html\n  <div>\n  ```\n\nA\n')
    // 0.1.17 wrote the block without the blank line; both spellings are the same tight list.
    expect(tree(source)).toBe(tree('- text\n  ```=html\n  <div>\n  ```\n\nA\n'))
    expect(render(source, { rawHtml: true })).toBe('<ul>\n  <li>text\n<div>\n  </li>\n</ul>\n<p>A</p>')
  })

  it('splits the paragraph around the block and keeps a line comment in it', () => {
    expect(fromGfm('1. a\n   <table><tr><td>x</td></tr></table>\n2. b\n'))
      .toBe('. a\n\n  ```=html\n  <table><tr><td>x</td></tr></table>\n  ```\n. b\n')
    expect(fromGfm('- a\n  <!--x-->\n  b\n')).toBe('- a\n  %% x\n  b\n')
    expect(fromGfm('- a\n  <!--x\n  y-->\n- b\n')).toBe('- a\n\n  %%%\n  x\n  y\n  %%%\n- b\n')
    expect(fromGfm('- a <!--x--> b\n')).toBe('- a `<!--x-->`{=html} b\n')
  })

  it('reads an indented comment as a comment', () => {
    expect(fromGfm('  <!--x-->\n')).toBe('%% x\n')
    expect(fromGfm('- a\n   <!--x-->\n')).toBe('- a\n  %% x\n')
  })
})
