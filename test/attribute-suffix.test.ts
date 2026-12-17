import { expect, it } from 'vitest'
import { emptyMemo, readAttributeBlock } from '../src/attributes.ts'
import { scanInline } from '../src/inline-scan.ts'
import { acquireInlineState, releaseInlineState } from '../src/inline-state.ts'
import { render, renderWithDiagnostics } from '../src/index.ts'

it('keeps incomplete assignments literal and reads later attributes independently', () => {
  for (const n of [2, 4096]) {
    const source = '{a=x'.repeat(n) + ' b'.repeat(n) + '!'
    expect(render(source)).toBe('<p>' + source + '</p>')
  }
  expect(render('[x]{a=x{b=y c}')).toBe('<p><span a="x{b=y" c="">x</span></p>')
  expect(render('{a=x{b=y c! [x]{a=z}')).toBe('<p>{a=x{b=y c! <span a="z">x</span></p>')
})

it('remembers nested assignments in every failed bare value, excluding quoted text', () => {
  const text = '{a=x{b=y k="a{c=z}" d=v{e=w bare!'
  const memo = emptyMemo()
  expect(readAttributeBlock(text, 0, text.length, memo, null)).toBe(-1)
  expect(memo.nestedValues?.rejects(text.indexOf('y'), text.length)).toBe(true)
  expect(memo.nestedValues?.rejects(text.indexOf('w'), text.length)).toBe(true)
  expect(memo.nestedValues?.rejects(text.indexOf('z'), text.length)).toBe(false)
  expect(readAttributeBlock(text, text.indexOf('{c'), text.length, memo, null)).toBe(text.indexOf('}') + 1)
})

it('does not reuse a failed suffix beyond its input limit or after a successful read', () => {
  const text = '{a=x{b=y c}'
  const memo = emptyMemo()
  expect(readAttributeBlock(text, 0, text.length - 1, memo, null)).toBe(-1)
  expect(readAttributeBlock(text, 4, text.length, memo, null)).toBe(text.length)
  expect(readAttributeBlock(text, 0, text.length, memo, null)).toBe(text.length)
  expect(readAttributeBlock(text, 4, text.length, memo, null)).toBe(text.length)
})

it('includes directly parsed values after spaced braces and releases the memo with its source', () => {
  const text = '{ a=x'.repeat(4096) + '{b=y bare!'
  const state = acquireInlineState()
  scanInline(state, text, [0, text.length], 0, 2, true)
  expect(state.nestedValues?.rejects(9, text.length)).toBe(true)
  releaseInlineState(state)
  expect(state.nestedValues).toBeNull()
  expect(render(text)).toBe('<p>' + text + '</p>')
})

it('locates the duplicate id after a long rejected assignment', () => {
  const source = '[w]{#y}\n\n[' + '{a=x'.repeat(6000) + '\t!]{#y}'
  const { diagnostics } = renderWithDiagnostics(source)
  expect(diagnostics).toContainEqual(expect.objectContaining({
    code: 'duplicate-id', range: { startOffset: source.lastIndexOf('#'), endOffset: source.length - 1 },
  }))
})

it('keeps an authored id inside the quoted part of a failed diagnostic probe', () => {
  const source = '[w]{#y}\n\n[\\{a="]{#y k=z t=" b=fail"}'
  expect(renderWithDiagnostics(source).diagnostics).toContainEqual(expect.objectContaining({
    code: 'duplicate-id', range: { startOffset: 17, endOffset: 19 },
  }))
})

it('reads independent malformed attribute lines at increasing source offsets', () => {
  const line = '{a=x{b=y c!}'
  expect(render((line + '\n\n').repeat(4000))).toBe(Array<string>(4000).fill('<p>' + line + '</p>').join('\n'))
})

it('ranges a denied attribute after rejected probes inside the link label', () => {
  const source = '[`' + '{ a=x'.repeat(4000) + ' b!`](u){ping=ftp:x}'
  const { diagnostics } = renderWithDiagnostics(source, { urlPolicy: { allow: ['https'] } })
  expect(diagnostics).toContainEqual(expect.objectContaining({
    code: 'destination-denied', range: { startOffset: source.lastIndexOf('ftp:'), endOffset: source.length - 1 },
  }))
})
