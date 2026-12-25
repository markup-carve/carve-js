import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { format } from '../src/index.ts'
import { writtenAs } from './support/written-as.ts'

describe('text around a pair that ends with its own braced opener (carve-js#6741)', () => {
  it.each([
    ['<p>1 { 2 } <em>{/{/</em>/}</p>', '1 { 2 } {/\\{/\\{//}/}'],
    ['<p><code>="</code> <em>{/{/</em>/}</p>', '`="` {/\\{/\\{//}/}'],
    ['<p>a/b <em>{/{/</em>/}</p>', 'a/b {/\\{/\\{//}/}'],
    ['<blockquote><p>x="</p><p><em>{/{/</em>/}</p></blockquote>', '> x=\\"\n>\n> {/\\{/\\{//}/}'],
    // An earlier opener can still take the closer behind the pair.
    ['<p>/x <em>{/{/</em>/}</p>', '\\/x {/\\{\\/\\{\\//}\\/}'],
    ['<p>{/x <em>{/{/</em>/}</p>', '{/x {/\\{/\\{//}\\/}'],
  ])('writes %s', (html, expected) => {
    const { source } = importDocument(html, { from: 'html' })
    expect(source).toEqual(writtenAs(`${expected}\n`))
    expect(format(source)).toBe(source)
  })
})
