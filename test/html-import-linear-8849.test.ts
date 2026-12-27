// carve#8849: parse5 compares each attribute name with all names of its tag, and walks its open elements for each block
// start tag and each formatting element. The HTML import does neither again and again.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { rawHtmlElements } from '../import/src/raw-html-elements.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const MANY = 100_000
const MANY_ATTRIBUTES = 30_000
const attributes = (count: number): string => Array.from({ length: count }, (_, at) => `a${at}=${at}`).join(' ')
const result = (input: string): ReturnType<typeof importDocument> => importDocument(input, { from: 'html' })

// The large inputs take up to minutes when the time grows with the square of its size.
describe('HTML import in linear time (carve#8849)', () => {
  it('keeps the first of each attribute name', () => {
    expect(result(`<div ${attributes(40)} A3=x a39=x B=y b=z>t</div>`).source)
      .toBe(`{${attributes(40)} b=y}\n:::\nt\n:::\n`)
  })

  it('reads many attributes on one tag', () => {
    const [element] = rawHtmlElements(`<p ${attributes(MANY_ATTRIBUTES)}>`)
    expect(element?.attrs).toHaveLength(MANY_ATTRIBUTES)
    expect(element?.attrs.at(-1)).toEqual({ name: `a${MANY_ATTRIBUTES - 1}`, value: String(MANY_ATTRIBUTES - 1) })
    expect(result(`<p>x</p ${attributes(MANY_ATTRIBUTES)}>`).source).toBe('x\n')
  })

  it('drops a deep body for a late frameset', () => {
    for (const body of ['<div>', '<ul><ol>', '<b><span><div>', '<section></p>']) {
      const { source, diagnostics } = result(`<!DOCTYPE html>${body.repeat(MANY / 2)}<frameset>`)
      expect(source).toBe('\n')
      expect(diagnostics.map(({ code }) => code)).toEqual(['import-element-dropped', 'import-element-mapped'])
    }
  })

  it('refuses blocks between runs in bold', () => {
    expect(() => result(`<b>${`${'<span>'.repeat(20)}<div>`.repeat(MANY / 20)}`))
      .toThrow('Foreign input exceeds the engine tree depth limit of 616')
  })

  it('resets the insertion mode below very many selects', () => {
    expect(rawHtmlElements(`${'<select><object>'.repeat(MANY)}<table></table><i id=x>`)).toHaveLength(1)
  })

  it.each([
    ['tables', '', '<select><object>', '<table></table>'],
    ['end tags of a header cell', '<table><tr><td>', '<object>', '</th>'],
  ])('reads %s in very many open scopes', (_name, before, open, inside) => {
    const read = (count: number) => () => rawHtmlElements(before + open.repeat(count) + inside.repeat(count * 4))
    expect(linearityExcess(read(500), read(4000), 8)).toBeLessThan(LINEARITY_LIMIT)
  })

  it.each([
    ['objects in a select', '<select>', '<object>', ''],
    ['objects and marks in a select', '<select>', '<object><b>', ''],
    ['closed objects in a select', '<select>', '<object>', '</object>'],
    ['objects that their select closes', '', '<select><object></select>', ''],
    ['end tags in SVG descriptions', '', '<svg><desc>', '</x><svg>'],
  ])('nests very many %s', (_name, before, open, after) => {
    const read = (count: number) => () => rawHtmlElements(before + open.repeat(count) + after.repeat(count))
    expect(linearityExcess(read(5000), read(40_000), 8)).toBeLessThan(LINEARITY_LIMIT)
  })

  it('knows what is in scope after an element left the middle of the stack', () => {
    // `<li>` closes no paragraph, so the second `<p>` stands in the item.
    expect(result('<p><li><p>xx').source).toBe('xx\n')
    // `</b>` takes the spans out of the stack and puts a new `<b>` in it; `</p>` then closes the paragraph.
    expect(result('<p><b><button><span><div>a</b>b<div>c</p>d').source).toMatchInlineSnapshot(`
      "[[{*a*}b [c d]{}]{}]{}
      "
    `)
    expect(result('<h1><i><div><a href="x"><div>a</i></h1>b<h2>c').source).toMatchInlineSnapshot(`
      "= [/[](x)/[[/a/]{}](x)]{}

      [b [c]{}](x)
      "
    `)
  })
})
