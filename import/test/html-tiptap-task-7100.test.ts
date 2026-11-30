import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const html = (input: string, adapter: 'tiptap' | 'generic' = 'tiptap'): { source: string, codes: string[] } => {
  const result = importDocument(input, { from: 'html', adapter })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

// Port of carve-php 0.1.18 tests/TestCase/Converter/AConsumedCheckboxIsNotReportedAsDroppedTest.php
// (testALabelWrappedCheckboxReportsNothingAboutItself).
describe('carve#7100: a Tiptap task item reads its labeled box as the task box (C2-M-032, C2-M-102)', () => {
  const item = (attrs: string, box: string, body: string): string =>
    `<ul data-type="taskList"><li${attrs}><label>${box}</label><div>${body}</div></li></ul>`

  it('imports the 0.1 reproduction as a task item', () => {
    expect(html(item(' data-checked="false"', '<input type="checkbox">', 'a'))).toEqual({ source: '- [ ] a\n', codes: [] })
  })

  it.each(['CHECKBOX', 'Checkbox', 'chEckBox', 'cHECKBOx'])('reads the box type %s as the lowercase spelling', spelling => {
    expect(html(item(' data-checked="false"', `<input type="${spelling}">`, 'a'))).toEqual({ source: '- [ ] a\n', codes: [] })
  })

  it('reads the same with the generic adapter', () => {
    expect(html(item(' data-checked="false"', '<input type="checkbox">', 'a'), 'generic').source).toBe('- [ ] a\n')
  })

  it('reads the checked state from data-checked or the box', () => {
    expect(html(item(' data-checked="true"', '<input type="checkbox">', 'a')).source).toBe('- [x] a\n')
    expect(html(item(' data-checked="true"', '<input type="checkbox" checked="checked">', 'a')).source).toBe('- [x] a\n')
  })

  it('reads the markup Tiptap writes: taskItem, an empty span in the label, a paragraph body', () => {
    const input = '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox"'
      + ' checked="checked"><span></span></label><div><p>a</p></div></li><li data-checked="false" data-type="taskItem">'
      + '<label><input type="checkbox"><span></span></label><div><p>b</p></div></li></ul>'
    expect(html(input)).toEqual({ source: '- [x] a\n- [ ] b\n', codes: [] })
  })

  it('keeps editor attributes that carry other values, and other item attributes', () => {
    expect(html('<ul data-type="x"><li data-checked="maybe" class="c"><label><input type="checkbox"></label><div>a</div></li></ul>').source)
      .toBe('{data-type=x}\n-{.c data-checked=maybe} [ ] a\n')
  })

  it('leaves a label with other content and a list without a task alone', () => {
    expect(html('<ul><li><label><input type="checkbox"> x</label></li></ul>').source).not.toMatch(/\[ \]/)
    expect(html('<ul data-type="taskList"><li data-checked="false">a</li></ul>').source)
      .toBe('{data-type=taskList}\n-{data-checked=false} a\n')
  })

  it('drops a further direct box after a labeled one', () => {
    expect(html(item('', '<input type="checkbox">', '<input type="checkbox">a')).codes).toContain('import-element-dropped')
  })
})

describe('carve#7100: list spacing around a labeled box (C2-M-033, C2-H-186)', () => {
  const two = (list: string): string => `${list}<li><label><input type="checkbox"></label><div><p>a</p></div></li>`
    + '<li><label><input type="checkbox"></label><div><p>b</p></div></li></ul>'

  it('reads a list of Tiptap items as tight, as 0.1 did: the body div is no first paragraph', () => {
    expect(html(two('<ul data-type="taskList">'))).toEqual({ source: '- [ ] a\n- [ ] b\n', codes: [] })
  })

  it('accepts data-carve-loose: the label of the box is no bare run', () => {
    expect(html(two('<ul data-carve-loose>'))).toEqual({ source: '- [ ] a\n\n- [ ] b\n', codes: [] })
  })
})
