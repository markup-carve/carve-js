import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'

function spellings(): string[] {
  const out: string[] = []
  for (let mask = 0; mask < 256; mask++) {
    out.push([...'checkbox'].map((ch, at) => ((mask >> at) & 1) === 1 ? ch.toUpperCase() : ch).join(''))
  }
  return out
}

function html(source: string): { source: string, codes: string[] } {
  const result = importDocument(source, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => `${entry.code}@${entry.range?.startOffset}`) }
}

describe('HTML import compares the checkbox type without ASCII case (carve#7099)', () => {
  // Port of carve-php 0.1.18 tests/TestCase/Converter/AConsumedCheckboxIsNotReportedAsDroppedTest.php,
  // testAConsumedCheckboxReportsNothing and testACheckedConsumedCheckboxReportsNothing.
  for (const spelling of ['checkbox', 'CHECKBOX', 'Checkbox', 'chEckBox', 'cHECKBOx']) {
    it(`reads ${spelling} as the task box with no loss`, () => {
      expect(html(`<ul><li><input type="${spelling}"> a</li></ul>`)).toEqual({ source: '- [ ] a\n', codes: [] })
      expect(html(`<ul><li><input type="${spelling}" checked> a</li></ul>`)).toEqual({ source: '- [x] a\n', codes: [] })
    })
  }

  // Port of testTheSecondCheckboxInAnItemIsTheOneReported: the first box is the marker, the second is dropped.
  it('consumes the uppercase first box and reports the second', () => {
    const source = '<ul><li><input type="CHECKBOX"><input type="checkbox"> a</li></ul>'
    const result = importDocument(source, { from: 'html' })
    expect(result.source).toBe('- [ ] a\n')
    const dropped = result.diagnostics.filter(entry => entry.code === 'import-element-dropped')
    expect(dropped.map(entry => entry.range?.startOffset)).toEqual([source.indexOf('<input type="checkbox">')])
  })

  it('gives every spelling the result of the lowercase one across 512 shapes', () => {
    const shapes = [
      (type: string): string => `<ul><li><input type="${type}"> a</li></ul>`,
      (type: string): string => `<ol><li><input type="${type}" checked><p>a</p><p>b</p></li></ol>`,
    ]
    let checked = 0
    for (const shape of shapes) {
      const expected = html(shape('checkbox'))
      for (const spelling of spellings()) {
        expect(html(shape(spelling)), spelling).toEqual(expected)
        checked++
      }
    }
    expect(checked).toBe(512)
  })

  it('still reads a type that is not the checkbox keyword as raw', () => {
    for (const type of ['checkboxx', ' checkbox', 'check box', 'radio']) {
      expect(html(`<ul><li><input type="${type}"> a</li></ul>`).source).toBe('- a\n')
    }
  })
})
