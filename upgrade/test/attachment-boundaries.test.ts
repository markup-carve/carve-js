import { describe, expect, it } from 'vitest'
import { carveToHtml } from '../../build/engine-0.1/index.js'
import { render } from '../../src/index.ts'
import { canWriteUpgrade, upgrade } from '../src/index.ts'

describe('0.1 attachment boundaries', () => {
  it('1031 closes the item fence before moving the parent opener to column zero', () => {
    const source = '- p\n+\n```\na\n\n ```\n  zq\n'
    const result = upgrade(source)
    expect(result.output).toBe('- p\n\n  ```\n  a\n\n  ```\n```\n zq\n')
    expect(result.check).toBe('pass')
    expect(render(result.output)).toBe(carveToHtml(source))
    expect(canWriteUpgrade(result)).toBe(true)
  })

  it('refuses a lost run at a nested attachment that ends before the outer paragraph', () => {
    const result = upgrade('> > +\n: ```\n> > q\n')
    expect(result.check).toBe('explained')
    expect(canWriteUpgrade(result)).toBe(false)
  })

  it.each([
    ['> +\n: ```\n> q\n', '> : ```\n>\n> q\n', ['```']],
    ['> +\n: ````\n> q```\n', '> : ````\n>\n> q```\n', ['````', '```']],
  ] as const)('0945 explains only the empty code spans and refuses to write %j', (source, output, runs) => {
    const result = upgrade(source)
    expect(result.output).toBe(output)
    expect(result.check).toBe('explained')
    expect(canWriteUpgrade(result)).toBe(false)
    const reports = result.records.filter((record) => record.entry === 'U-439')
    expect(reports.map(({ range }) => source.slice(range!.startOffset, range!.endOffset))).toEqual(runs)
    let expected = carveToHtml(source)
    for (const run of runs) expected = expected.replace('<code></code>', run)
    expect(render(output)).toBe(expected)
  })
})
