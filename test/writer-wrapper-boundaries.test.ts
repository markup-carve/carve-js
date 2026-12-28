import { expect, it } from 'vitest'
import type { Inline } from '../src/ast.ts'
import { formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const paragraph = (...children: Inline[]) => writeWithDiagnostics({
  type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
})

it('preserves a nested reference before a later caret label', () => {
  const source = '^[*[^x]* [\\^]()'
  expect(writeWithDiagnostics(parse(source))).toEqual({ source: writtenAs(source + '\n'), diagnostics: [] })
})

it('keeps label repairs local to the wrapper that exposed the bracket', () => {
  const result = paragraph(caps(text('x')), { type: 'link', href: 'u', children: [text('{k="]"}')] })
  expect(result.source).toBe('x[{k="]"}](u)\n')
  expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0'])
})

it('retains the independent loss of a tag that runs into a word', () => {
  const result = paragraph(caps(text('a'), { type: 'tag', name: 'abc' }))
  expect(result.diagnostics.map(d => d.path)).toEqual(['/children/0/children/0', '/children/0/children/0/children/1'])
})

it('recognizes the typed opener when planning the previous container', () => {
  const result = formatWithDiagnostics('- a\n\n---x\r')
  expect(result.source).toBe(' - a\n\n ---x\r\n')
  expect(result.diagnostics.map(d => d.path)).toEqual(['/children/1/children/1/value'])
})

it('reads the actual text on both sides of flattened pair boundaries', () => {
  expect(paragraph(text('abc'), caps(text('_x_'))).source).toBe('abc_x_\n')
  expect(paragraph(text('_x'), caps(text('_'))).source).toBe('\\_x_\n')
  expect(paragraph({ type: 'strong', children: [caps(text('{')), text('*x')] }).source).toBe('*{*x*\n')
})
