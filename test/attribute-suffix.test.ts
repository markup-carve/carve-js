import { expect, it } from 'vitest'
import { emptyMemo, readAttributeBlock } from '../src/attributes.ts'
import { render } from '../src/index.ts'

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
  expect([...memo.nestedValues!.failed.keys()]).toEqual([text.indexOf('y'), text.indexOf('w')])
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
