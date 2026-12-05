import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { generateAstNestedTypes } from '../scripts/generate-ast-nested-types.ts'
import { TASK_MARKS } from '../src/ast-nested-types.ts'
import { TASK_STATUS } from '../src/tree-tables.ts'

it('keeps finite marker and task domains derived from the AST schema', () => {
  const root = join(import.meta.dirname, '..')
  const schema = readFileSync(join(root, 'data/ast-schema.json'), 'utf8')
  const types = readFileSync(join(root, 'src/ast-nested-types.ts'), 'utf8')
  expect(types).toBe(generateAstNestedTypes(schema))
})

it('keeps task marks accepted by the tree reader aligned with the schema', () => {
  expect([...TASK_MARKS].sort()).toEqual([...TASK_STATUS.keys()].sort())
})
