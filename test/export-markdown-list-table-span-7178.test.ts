import { describe, expect, it } from 'vitest'
import { listTableExtension } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import { CarveExportError, toMarkdown } from '../src/export/index.ts'

const source = '::: list-table\n- - a\n  - b\n- - ^\n  - <\n:::\n'

describe('Markdown export of list-table spans (carve#7178)', () => {
  it('reports each flattened mark while preserving the table output', () => {
    const result = toMarkdown(parse(source, { extensions: [listTableExtension] }))
    expect(result.output).toBe('|  |  |\n| --- | --- |\n| a | b |\n|  |  |\n')
    expect(result.diagnostics.map(({ code }) => code)).toEqual([
      'table-header-row-demoted', 'table-span-flattened', 'table-span-flattened',
    ])
    expect(result.diagnostics.slice(1).map(({ path }) => path)).toEqual([
      '/children/0/slots/rows/0/children/1/children/0/children/0',
      '/children/0/slots/rows/0/children/1/children/0/children/1',
    ])
  })

  it('counts both span losses under strictLosses and a diagnostic cap', () => {
    const tree = parse(source, { extensions: [listTableExtension] })
    try {
      toMarkdown(tree, { strictLosses: true, maxLosses: 1 })
      throw new Error('strictLosses accepted flattened span marks')
    } catch (error) {
      expect(error).toBeInstanceOf(CarveExportError)
      if (!(error instanceof CarveExportError)) throw error
      expect(error.diagnostics.map(({ code }) => code)).toEqual(['table-header-row-demoted'])
      expect(error.suppressedDiagnostics).toBe(2)
    }
  })

  it('keeps one loss for a native table span anchor', () => {
    const result = toMarkdown(parse('| a | < |\n'))
    expect(result.diagnostics.map(({ code }) => code)).toEqual(['table-span-flattened'])
    expect(result.diagnostics[0]?.path).toBe('/children/0/children/0/children/0/children/0')
  })
})
