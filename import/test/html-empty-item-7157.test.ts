import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const html = (input: string, options: { listTable?: boolean } = {}) => importDocument(input, { from: 'html', ...options })

describe('C2-M-116: an empty HTML item or description holds an empty line comment (carve#7157)', () => {
  it.each([
    ['<ul>\n<li></li>\n</ul>', '- %%\n', '<ul>\n  <li></li>\n</ul>'],
    ['<ol><li></li><li>a</li></ol>', '. %%\n. a\n', '<ol>\n  <li></li>\n  <li>a</li>\n</ol>'],
    ['<ul><li><p></p></li></ul>', '- %%\n', '<ul>\n  <li></li>\n</ul>'],
    ['<ul><li id="x"></li></ul>', '-{#x} %%\n', '<ul>\n  <li id="x"></li>\n</ul>'],
    ['<ul><li><ul><li></li></ul></li></ul>', '- - %%\n', '<ul>\n  <li>\n    <ul>\n      <li></li>\n    </ul>\n  </li>\n</ul>'],
    ['<ul><li> </li><li>b</li></ul>', '- %%\n- b\n', '<ul>\n  <li></li>\n  <li>b</li>\n</ul>'],
    ['<dl><dt>a</dt><dd></dd></dl>', ':: a\n: %%\n', '<dl>\n  <dt>a</dt>\n  <dd></dd>\n</dl>'],
  ])('%j', (input, source, rendered) => {
    const result = html(input)
    expect(result.source).toBe(source)
    expect(result.diagnostics).toEqual([])
    expect(render(result.source)).toBe(rendered)
  })

  it('keeps the mark of an empty task item (CC-2613)', () => {
    const result = html('<ul><li><input type="checkbox"></li></ul>')
    expect(result.source).toBe('- [ ] %%\n')
    expect(result.document.children).toEqual([{ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', task: { mark: ' ' }, children: [{ type: 'comment', form: 'line', value: '' }] }] }])
  })

  it('fills an item whose only block is a list C2-M-070 drops (CC-2616)', () => {
    const result = html('<ul><li><ul></ul></li></ul>')
    expect(result.source).toBe('- %%\n')
    expect(result.diagnostics.map(entry => entry.code)).toEqual(['import-structure-repaired'])
  })

  it('fills an empty item inside a list-table cell with listTable on and off', () => {
    const input = '<table><tr><td><ul><li></li></ul><p>b</p></td></tr></table>'
    expect(html(input, { listTable: true }).source).toBe('::: list-table\n- - - %%\n\n    b\n:::\n')
    // Off, the cell's blocks stay unspellable (C2-M-074), but the item itself is filled.
    const cell = JSON.stringify(html(input).document.children)
    expect(cell).toContain('{"type":"list_item","children":[{"type":"comment","form":"line","value":""}]}')
  })
})
