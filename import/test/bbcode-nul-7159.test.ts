import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const source = (input: string): string => importDocument(input, { from: 'bbcode' }).source

it('reads U+0000 as U+FFFD, as the other routes and 0.1 do (carve#7159, 0.1 the-ast-json-ingest-replaces-a-nul)', () => {
  const imported = source('a\0b')
  expect(imported).toBe('a�b\n')
  expect(render(imported)).toBe('<p>a�b</p>')
  expect(source('[url=https://e.com/\0]a\0[/url]')).toBe(source('[url=https://e.com/�]a�[/url]'))
  expect(source('[list][*]a\0[list][*]i[/list][*]b[/list]')).toBe('- a�\n  - i\n- b\n')
  expect(source('[code]a\0b[/code]')).toBe('```\na�b\n```\n')
})
