import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('paragraph ending in an inline soft break (carve-js#6030)', () => {
  it.each([
    ['x{*a\n*}\n\ny\n', 'x**a**\n\ny\n'],
    ['x{/a\n/}\n\ny\n', 'x*a*\n\ny\n'],
    ['x{*a\n*}\n\n= y\n', 'x**a**\n\n# y\n'],
    ['x{*a\n*}\n\n- y\n', 'x**a**\n\n- y\n'],
    ['x{*a\n*}\n\ny\n\nz\n', 'x**a**\n\ny\n\nz\n'],
  ])('keeps one block gap for %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
