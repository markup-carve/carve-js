import { expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { readCoreWithLayout } from '../src/core-read.ts'
import { format } from '../src/format.ts'
import { writeTree } from '../src/write.ts'

it('keeps authored list spelling through the lower-level layout reader', () => {
  const source = '1. one\n2. two\n'
  const publicRead = parseWithLayout(source)
  const coreRead = readCoreWithLayout(source)
  expect(coreRead).toEqual({ tree: publicRead.tree, layout: publicRead.layout })
  expect(writeTree(coreRead.tree, { layout: coreRead.layout }, true, source).source).toBe(format(source))
  expect(format(source)).toBe(source)
})
