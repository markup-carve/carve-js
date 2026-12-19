import { expect, it } from 'vitest'
import { type Inline, writeWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph, text } from './support/tree.ts'

it('uses the following spelling once through nested interchange wrappers (carve#8356)', () => {
  for (const depth of [3, 32]) {
    let node: Inline = { type: 'small_caps', children: [text('b')] }
    for (let i = 0; i < depth; i++) node = { type: 'small_caps', children: [text('a\\'), node] }
    const result = writeWithDiagnostics(documentOf(paragraph(node)))
    expect(result.source).toBe('a\\'.repeat(depth) + 'b\n')
    expect(result.diagnostics.map(d => d.code)).toEqual(Array(depth + 1).fill('structure-unspellable'))
  }
})

it('protects the backslash before text attributes and line comment spacing', () => {
  const comment: Inline = { type: 'comment', form: 'line', value: 'c' }
  const tree = documentOf(paragraph({ ...text('a\\'), attrs: { classes: ['c'] } }, comment))
  for (const check of [false, true]) {
    expect(writeWithDiagnostics(tree, { check }).source).toBe('a\\\\{.c} %% c\n')
  }
})

it('keeps each line comment separator behind the doubled backslash', () => {
  const children: Inline[] = []
  for (let i = 0; i < 1000; i++) {
    children.push(text('a\\'), { type: 'comment', form: 'line', value: 'c' }, { type: 'soft_break' })
  }
  const result = writeWithDiagnostics(documentOf(paragraph(...children, 'end')))
  expect(result.source).toBe('a\\\\ %% c\n'.repeat(1000) + 'end\n')
  expect(result.diagnostics).toEqual([])
})
