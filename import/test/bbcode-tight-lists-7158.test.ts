import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const source = (input: string): string => importDocument(input, { from: 'bbcode' }).source

it('writes a list with a nested list tight (carve#7158, 0.1 a-bbcode-list-is-written-at-the-column-it-occupies)', () => {
  const imported = source('[list]\n[*]outer one\n[list]\n[*]inner\n[/list]\n[*]outer two\n[/list]\n')
  expect(imported).toBe('- outer one\n  - inner\n- outer two\n')
  expect(render(imported)).not.toContain('<p>')
})

it('writes every BBCode list tight, as 0.1 did (carve#7158)', () => {
  expect(source('[list][*]a[quote]q[/quote][*]b[/list]')).toBe('- a\n\n  > q\n- b\n')
  expect(source('[list][*]a[code]x[/code][*]b[/list]')).toBe('- a\n\n  ```\n  x\n  ```\n- b\n')
  expect(source('[list][*]a\n\nb[*]c[/list]')).toBe('- a\n\n  b\n- c\n')
  expect(source('[list=1][*]a[list][*]i[/list][*]b[/list]')).toBe('. a\n  - i\n. b\n')
  expect(source('[quote][list][*]a[list][*]i[list][*]j[/list][*]k[/list][*]b[/list][/quote]'))
    .toBe('> - a\n>   - i\n>     - j\n>   - k\n> - b\n')
  // The HTML route (a link in a link) gives the same spacing.
  expect(source('[list][*][url=https://a.b]x [url=https://c.d]y[/url][/url][list][*]i[/list][*]b[/list]'))
    .not.toContain('\n\n')
})
