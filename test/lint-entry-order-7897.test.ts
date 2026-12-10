import { describe, expect, it } from 'vitest'
import { sourceOrder } from '../lint/entry-order.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type DiagnosticCode } from '../src/diagnostic-codes.ts'

const entry = (code: string, start: number | undefined, end = start, chain: number[] = []): Diagnostic => ({
  code: code as DiagnosticCode, severity: 'warning', channel: 'lint', message: '',
  ...(start === undefined ? {} : { range: { startOffset: start, endOffset: end ?? start } }),
  ...(chain.length === 0 ? {} : { file: 'b.crv', includedBy: chain.map((at) => ({ range: { startOffset: at, endOffset: at + 1 } })) }),
})

const order = (entries: Diagnostic[]): string[] =>
  sourceOrder(entries).map((item) => `${item.code}@${item.includedBy?.map((step) => step.range.startOffset).join('>') ?? ''}${item.range?.startOffset ?? '-'}:${item.range?.endOffset ?? '-'}`)

describe('C2-W-164: lint entries in source order (carve#7897)', () => {
  it('orders by start, then code, then end', () => {
    expect(order([entry('b', 4, 9), entry('a', 4, 6), entry('b', 4, 5), entry('z', 1)]))
      .toEqual(['z@1:1', 'a@4:6', 'b@4:5', 'b@4:9'])
  })

  it('puts an included file at its include, after the include\'s own entries', () => {
    expect(order([entry('a', 0, 3, [4]), entry('z', 4), entry('m', 9), entry('a', 2, 3, [4, 0])]))
      .toEqual(['z@4:4', 'a@40:3', 'a@4>02:3', 'm@9:9'])
  })

  it('puts an entry without a range after the ranged entries of its file', () => {
    expect(order([entry('b', undefined), entry('a', undefined), entry('c', 7)]))
      .toEqual(['c@7:7', 'a@-:-', 'b@-:-'])
  })
})
