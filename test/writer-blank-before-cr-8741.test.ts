// C2-W-016, C2-W-022: a blank before the CR that a line ending takes stands at the end of the line (carve#8741).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { formatWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })

function write(...children: Inline[]): [string, (string | undefined)[]] {
  const paragraph: Block = { type: 'paragraph', children }
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [paragraph] }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ path }) => path)]
}

describe('a blank before the CR at the end of the input', () => {
  it.each([
    ['a \r', 'a\r\n'], ['a\t\r', 'a\r\n'], ['a \t \r ', 'a\r\n'], ['= a \r', '= a\r\n'], ['> a \r', '> a\r\n'], ['- a \r', '- a\r\n'],
    [':: t\n: a \r', ':: t\n: a\r\n'], ['*a* \r', '*a*\r\n'], ['b\na \r', 'b\na\r\n'], ['{.a} [ ]\t\r', '\\{.a} [ ]\r\n'],
  ])('is not written for %j', (source, expected) => {
    const formatted = formatWithDiagnostics(source)
    expect(formatted.source).toBe(expected)
    expect(formatted.diagnostics.map(({ code }) => code)).toEqual(['field-unspellable'])
  })

  it('keeps the blank of a marker', () => {
    for (const source of ['- [ ] \r', '= \r', '> \r']) expect(formatWithDiagnostics(source).source).toBe(`${source}\n`)
  })

  it('is dropped where the CR is a text of its own, and before a soft break', () => {
    expect(write(text('a '), text('\r'))).toEqual(['a\r\n', ['/children/0/children/1/value']])
    expect(write(text('a \r'), { type: 'soft_break' }, text('b'))).toEqual(['a\r\nb\n', ['/children/0/children/0/value']])
  })

  it('is dropped before one CR only', () => {
    const lost = ['/children/0/children/1/value']
    expect(write(text('a \r'), text('\r'))).toEqual(['a \r\r\n', lost])
    expect(write(text('a \r'), text(' \r'))).toEqual(['a \r\r\n', lost])
    expect(write(text('a \r'), text('\r\nb'))).toEqual(['a \r\r\nb\n', lost])
  })

  it('stays in a snippet value', () => {
    const { source, diagnostics } = formatWithDiagnostics('{$v}: a \r')
    expect([source, diagnostics.map(({ path }) => path)]).toEqual(['{$v}: a \r\n', ['/children/0/children/0/value']])
  })

  it('stays behind other content and in a pipe cell, where the CR ends no line', () => {
    expect(formatWithDiagnostics('a \rb').source).toBe('a \rb\n')
    expect(formatWithDiagnostics('| a \r |\n').source).toBe('| a \r |\n')
  })
})
