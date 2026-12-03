import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it.each([
  ['last bullet', '- x\n\n- \n', '- x\n\n- %%\n'],
  ['first bullet', '- \n\n- z\n', '- %%\n\n- z\n'],
  ['middle bullet', '- x\n\n- \n- z\n', '- x\n\n- %%\n\n- z\n'],
  ['ordered', '1. x\n\n2. \n', '. x\n\n. %%\n'],
  ['task', '- [ ] x\n\n- [ ] \n', '- [ ] x\n\n- [ ] %%\n'],
  ['quoted', '> - x\n>\n> - \n', '> - x\n>\n> - %%\n'],
])('keeps a Djot list loose when the %s item is empty (carve-js#6208)', (_, input, source) => {
  const result = importDocument(input, { from: 'djot' })
  expect(result.source).toBe(source)
  expect(result.diagnostics).toEqual([])
})

it.each([
  ['no separator', '- x\n- \n', '- x\n- %%\n'],
  ['blank before a nested list', '- x\n\n  - child\n- y\n', '- x\n  - child\n- y\n'],
])('does not make a Djot list loose for %s (carve-js#6208)', (_, input, source) => {
  expect(importDocument(input, { from: 'djot' }).source).toBe(source)
})
