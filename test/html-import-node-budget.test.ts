import { describe, expect, it } from 'vitest'
import { importDocument as importCore, ImportLimitError, type TableNode } from '../public/index.ts'
import { importDocument as importFormats } from '../public/formats.ts'

const html = (span: number): string => `<table><tr><td colspan="${span}">x</td></tr></table>`

describe('HTML import node budget', () => {
  for (const [name, run] of [['core', importCore], ['formats', importFormats]] as const) {
    it(`${name} accepts a budget at its boundary and refuses one below it`, () => {
      const input = '<p>x</p>'
      expect(() => run(input, { from: 'html', maxNodes: 1 })).toThrow(ImportLimitError)
      expect(run(input, { from: 'html', maxNodes: 2 }).source).toBe('x\n')
      expect(run(input, { from: 'html', maxNodes: 3 }).source).toBe('x\n')
    })

    it(`${name} charges generated table cells before expanding a span`, () => {
      expect(() => run(html(1000), { from: 'html', maxNodes: 100 })).toThrow(ImportLimitError)
      expect(() => run(html(1000), { from: 'html', maxNodes: 1003 })).toThrow(ImportLimitError)
      expect(run(html(1000), { from: 'html', maxNodes: 1004 }).source).toBe(
        run(html(1000), { from: 'html', maxNodes: 1005 }).source,
      )
    })
  }

  it('charges definition and summary elements once, as the 0.1 budget did', () => {
    const definition = '<dl><dt>T</dt><dd>D</dd></dl>'
    expect(() => importCore(definition, { from: 'html', maxNodes: 4 })).toThrow(ImportLimitError)
    expect(() => importCore(definition, { from: 'html', maxNodes: 5 })).not.toThrow()
    const details = '<details><summary></summary></details>'
    expect(() => importCore(details, { from: 'html', maxNodes: 1 })).toThrow(ImportLimitError)
    expect(() => importCore(details, { from: 'html', maxNodes: 2 })).not.toThrow()
  })

  it('charges cells generated below a row span before building the table', () => {
    const input = '<table><tr><td rowspan="20">x</td><td>a</td></tr>' + '<tr><td>b</td></tr>'.repeat(19) + '</table>'
    expect(() => importCore(input, { from: 'html', maxNodes: 82 })).toThrow(ImportLimitError)
    expect(() => importCore(input, { from: 'html', maxNodes: 83 })).not.toThrow()
  })

  it('charges every covered slot when a cell spans columns and rows', () => {
    const input = '<table><tr><td rowspan="3" colspan="3">x</td></tr><tr></tr><tr></tr></table>'
    expect(() => importCore(input, { from: 'html', maxNodes: 14 })).toThrow(ImportLimitError)
    expect(() => importCore(input, { from: 'html', maxNodes: 15 })).not.toThrow()
    expect(() => importCore(input, { from: 'html', maxNodes: 16 })).not.toThrow()
  })

  it('charges covered list-table items before materializing the list', () => {
    const input = '<table><tr><td rowspan="3" colspan="3"><p>x</p><p>y</p></td></tr><tr></tr><tr></tr></table>'
    expect(() => importCore(input, { from: 'html', listTable: true, maxNodes: 17 })).toThrow(ImportLimitError)
    expect(() => importCore(input, { from: 'html', listTable: true, maxNodes: 18 })).not.toThrow()
  })

  it.each([1000, 1001, 65537, 1_000_000_000])('clamps colspan %i to 1,000 without a diagnostic', (span) => {
    const result = importCore(html(span), { from: 'html' })
    const table = result.document.children[0] as TableNode
    expect(table.columns).toHaveLength(1000)
    expect(table.children[0]?.type).toBe('table_body')
    expect(result.source.split('|')).toHaveLength(1002)
    expect(result.diagnostics).toEqual([])
  })
})
