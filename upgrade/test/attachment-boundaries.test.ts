import { describe, expect, it } from 'vitest'
import { carveToHtml } from '../../build/engine-0.1/index.js'
import { render } from '../../src/index.ts'
import { canWriteUpgrade } from '../src/index.ts'
import { previewUpgrade as upgrade } from '../src/preview.ts'

describe('0.1 attachment boundaries', () => {
  it('1031 closes the item fence before moving the parent opener to column zero', () => {
    const source = '- p\n+\n```\na\n\n ```\n  zq\n'
    const result = upgrade(source)
    expect(result.output).toBe('- p\n\n  ```\n  a\n\n  ```\n```\n zq\n')
    expect(result.check).toBe('pass')
    expect(render(result.output)).toBe(carveToHtml(source))
    expect(canWriteUpgrade(result)).toBe(true)
  })

  it('uses the converted tilde opener for the new closer', () => {
    const source = '- p\n+\n~~~js\na\n\n ~~~\n  zq\n'
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(render(result.output)).toBe(carveToHtml(source))
  })

  it('leaves a later quote with a closed span alone', () => {
    const sibling = '\n> more `ok`\n> here\n'
    const result = upgrade('> +\n: ```\n> q\n' + sibling)
    expect(result.output).toBe('> : ```\n>\n> q\n' + sibling)
    expect(result.check).toBe('explained')
    expect(canWriteUpgrade(result)).toBe(false)
  })

  it('keeps an unrelated table difference out of the explanation', () => {
    const source = '> +\n: ```\n> q\n\n{valigns=top,bottom widths=40}\n| a | b | c |'
    expect(upgrade(source).check).toBe('mismatch')
  })

  it('blocks an already explained quote loss beside a repaired fence', () => {
    const source = '> +\n: ```\n>\n> q\n\n- p\n+\n```\na\n\n ```\n  zq\n'
    const result = upgrade(source)
    expect(result.check).toBe('explained')
    expect(canWriteUpgrade(result)).toBe(false)
  })

  it('reports the successful candidate on the original lines and keeps the BOM only once', () => {
    const source = '\uFEFF> +\n: ```\n> q `ok\n'
    const result = upgrade(source)
    expect(result.output).toBe('\uFEFF> : ```\n>\n> q `ok`\n')
    expect(result.records).toContainEqual(expect.objectContaining({ entry: 'U-258', line: 3 }))
  })

  it('does not close a tilde opener that U-116 cannot convert', () => {
    const result = upgrade('- p\n+\n~~~ js "a`b"\na\n\n ```\n  zq\n')
    expect(result.output).not.toContain('  ```\n```')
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
