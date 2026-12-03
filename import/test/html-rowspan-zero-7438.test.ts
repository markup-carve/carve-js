import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function imported(html: string): { source: string, codes: string[] } {
  const result = importDocument(html, { from: 'html' })
  return { source: result.source, codes: result.diagnostics.map(entry => entry.code) }
}

describe('C2-M-039: HTML rowspan zero reaches the end of its row group', () => {
  it('spans the remaining rows of an implied tbody without a repair', () => {
    expect(imported('<table><tr><th>A</th><th>B</th></tr><tr><td rowspan="0">x</td><td>1</td></tr>'
      + '<tr><td>2</td></tr></table>'))
      .toEqual({ source: '|= A |= B |\n| x | 1 |\n| ^ | 2 |\n', codes: [] })
  })

  it('has no span or repair in the last row', () => {
    expect(imported('<table><tr><td>A</td></tr><tr><td rowspan="0">x</td></tr></table>'))
      .toEqual({ source: '| A |\n| x |\n', codes: [] })
  })

  it('ends at the thead before the tbody', () => {
    expect(imported('<table><thead><tr><th rowspan="0">A</th><th>B</th></tr><tr><th>C</th></tr></thead>'
      + '<tbody><tr><td>1</td><td>2</td></tr></tbody></table>'))
      .toEqual({ source: '|= A |= B |\n|= ^ |= C |\n| 1 | 2 |\n', codes: [] })
  })

  it('reports a span clamped where leading header rows split the HTML group', () => {
    expect(imported('<table><tr><th rowspan="0">A</th><th>B</th></tr><tr><th>C</th></tr>'
      + '<tr><td>1</td><td>2</td></tr></table>'))
      .toEqual({ source: '|= A |= B |\n|= ^ |= C |\n| 1 | 2 |\n', codes: ['import-structure-repaired'] })
  })

  it('reports a span the inferred head cuts to one row', () => {
    expect(imported('<table><tbody><tr><th rowspan="0">A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>'))
      .toEqual({ source: '|= A |= B |\n| 1 | 2 |\n', codes: ['import-structure-repaired'] })
  })
})
