import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

describe('the text behind a pair that read on past its closer takes no backslash (carve#8487)', () => {
  it.each([
    ['<p><em>{/</em>}/\n= A</p>', '{/\\{//}}/\n= A'],
    ['<p><em>{/</em>}/</p>', '{/\\{//}}/'],
    ['<p><em>{/</em>}/ A</p>', '{/\\{//}}/ A'],
    ['<p><strong>a {*</strong>}*\nb</p>', '{*a \\{**}}*\nb'],
    ['<ul><li><em>{/</em>}/ A</li></ul>', '- {/\\{//}}/ A'],
  ])('imports %j as %j', (html, expected) => {
    const { source } = importDocument(html, { from: 'html' })
    expect(source).toEqual(writtenAs(`${expected}\n`))
    expect(format(source)).toBe(source)
  })

  // CC-8316 (carve#8350): an authored spelling of the same tree stays.
  it('keeps the authored escape', () => expect(format('/{\\//}/\nb')).toBe('/{\\//}/\nb\n'))
})
