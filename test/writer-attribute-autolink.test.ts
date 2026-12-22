import { expect, it } from 'vitest'
import { format } from '../src/index.ts'

it('rolls back the entire round exposing an autolink in a text attribute (carve#8380)', () => {
  const source = '<z><a><b> {k=(=x<x:y>}\n<z> end=<a>'
  expect(format(source)).toBe('\\<z>\\<a><b> {k=(=x<x:y>}\n\\<z> end=\\<a>\n')
  expect(format('<z> _a _b {k=<b>{_.x_}')).toBe('\\<z> \\_a _b {k=<b>{_.x_}\n')
})
