import { describe, expect, it } from 'vitest'
import { formatWithDiagnostics, parseWithDiagnostics } from '../src/index.ts'

const entries = (source: string): string[] =>
  formatWithDiagnostics(source).diagnostics.map((entry) => `${entry.code}@${entry.range?.startOffset ?? '-'}`)

describe('C2-W-165: formatWithDiagnostics lists its entries in source order (carve#8598)', () => {
  it('puts a finding about the whole document where it starts', () => {
    const source = '{#x}\na\n\n{#x}\nb\n\n``` php foo=\nx\n```\n'
    expect(entries(source)).toEqual(['duplicate-id@9', 'fence-title-syntax@24'])
    // The order of `parse` is not part of the rule and stays.
    expect(parseWithDiagnostics(source).diagnostics.map((entry) => entry.code)).toEqual(['fence-title-syntax', 'duplicate-id'])
  })

  it('lists a loss of the writer after the parse findings', () => {
    expect(entries('x\r\r\n\n{#x}\na\n\n{#x}\nb\n\n``` php foo=\nx\n```\n'))
      .toEqual(['duplicate-id@14', 'fence-title-syntax@29', 'field-unspellable@0'])
  })

  it('orders two findings of one node by where they start', () => {
    expect(entries('``` php foo=\nx\n')).toEqual(['unclosed-code-fence@0', 'fence-title-syntax@8'])
  })

  it.each([
    ['a footnote body', '[^a]: n\n\n  {#x}\n  c\n\n{#x}\nb[^a]\n\n``` php foo=\nx\n```\n'],
    ['a quote', '> {#x}\n> a\n\n{#x}\nb\n\n> ``` php foo=\n> x\n> ```\n'],
    ['a list item', '- {#x}\n  a\n- {#x}\n  b\n\n  ``` php foo=\n  x\n  ```\n'],
    ['characters of several bytes', 'é\n\n{#x}\nä\n\n{#x}\nb\n\n``` php foo=\nx\n```\n'],
  ])('holds the order in %s', (_name, source) => {
    const starts = formatWithDiagnostics(source).diagnostics.map((entry) => entry.range?.startOffset ?? -1)
    expect(starts.length).toBeGreaterThan(1)
    expect(starts).toEqual([...starts].sort((a, b) => a - b))
  })
})
