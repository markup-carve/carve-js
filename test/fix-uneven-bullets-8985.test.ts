import { describe, expect, it } from 'vitest'
import { fix, lint } from '../public/index.ts'

type FixOptions = Parameters<typeof fix>[1]

const bullets = { rules: { 'djot-plus-bullet': 'on' } } as FixOptions

function findings(source: string): Record<string, number> {
  const result: Record<string, number> = {}
  for (const { code } of lint(source)) result[code] = (result[code] ?? 0) + 1
  return result
}

describe('a plus list whose markers do not line up (carve#8985)', () => {
  it.each([
    ['with its first line indented', ' + a\n+ b\n+ c\n', ' - a\n- b\n- c\n', 3, { 'uneven-list-indent': 1 }],
    ['with a blank line between', '  + a\n\n+ b\n', '  - a\n\n- b\n', 2, { 'uneven-list-indent': 1 }],
    ['with each line further left', '   + a\n + b\n+ c\n', '   - a\n - b\n- c\n', 3, { 'uneven-list-indent': 2 }],
    ['in a quote', '>  + a\n> + b\n', '>  - a\n> - b\n', 2, { 'uneven-list-indent': 1 }],
    ['above a dash', '  + a\n- b\n', '  - a\n- b\n', 1, { 'uneven-list-indent': 1 }],
    ['with another fix', ' + **a**\n+ b ~~c~~\n', ' - *a*\n- b {~c~}\n', 2, { 'uneven-list-indent': 1 }],
    ['with many items', ` + a\n${'+ b\n'.repeat(40)}`, ` - a\n${'- b\n'.repeat(40)}`, 41, { 'uneven-list-indent': 1 }],
    ['one space deeper', '+ a\n + b\n', '- a\n - b\n', 2, { 'list-item-body-below-content-column': 1 }],
    ['below a number', '1. a\n  + b\n  + c\n', '1. a\n  - b\n  - c\n', 2, { 'list-item-body-below-content-column': 1 }],
    ['below a paragraph of the item', '+ a\n\n  t\n\n + b\n', '- a\n\n  t\n\n - b\n', 2, { 'list-item-body-below-content-column': 1 }],
    ['between two lists', '+ a\n\n    + b\n\n  + c\n', '- a\n\n    - b\n\n  - c\n', 3, { 'list-marker-below-content-column': 1 }],
    ['of many', ' + a\n+ b\n\nT\n\n'.repeat(40), ' - a\n- b\n\nT\n\n'.repeat(40), 80, { 'uneven-list-indent': 40 }],
  ])('is fixed %s', (_name, source, output, count, left) => {
    const result = fix(source, bullets)
    expect(result.output).toBe(output)
    expect(result.applied['djot-plus-bullet']).toBe(count)
    expect(findings(output)).toEqual(left)
  })

  it.each([
    ['in an item', '- > + a\n  > + b\n', '- > - a\n  > - b\n'],
    ['in two items', '- > 1. + a\n  >    + b\n', '- > 1. - a\n  >    - b\n'],
  ])('is fixed where it lines up in a quote %s', (_name, source, output) => {
    expect(fix(source, bullets)).toEqual({ output, applied: { 'djot-plus-bullet': 2 } })
  })

  it.each([
    ['of a list with a heading', '+ # h\n   + z\n  + b\n+ c\n', '- # h\n   - z\n  - b\n- c\n'],
    ['beside other fixes', '**y**\n\n  + a\n  + **q**\n+ b\n- c\n\n**z**\n', '*y*\n\n  - a\n  - *q*\n- b\n- c\n\n*z*\n'],
  ])('is fixed in each mark %s', (_name, source, output) => {
    expect(fix(source, bullets).output).toBe(output)
  })

  it('keeps a mark that shows an uneven table row, and still applies the other rules', () => {
    expect(fix('**y**\n\n+ | a | c |\n  | b |\n\n**z**\n', bullets).output).toBe('*y*\n\n+ | a | c |\n  | b |\n\n*z*\n')
  })
})
