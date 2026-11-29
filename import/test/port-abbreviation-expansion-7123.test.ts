import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

describe('released GFM abbreviation expansion spellings (carve#7123)', () => {
  // Port of carve-php 0.1.18 tests/MarkdownImportFixedPointTest.php::testImportUsesWriterSpellings.
  it.each([
    ['~~strike~~', '~strike~'],
    ['*italic*', '/italic/'],
    ['~~*both*~~', '~/both/~'],
    ['*~~both~~*', '/~both~/'],
    ['<del>strike</del>', '~strike~'],
    ['<s>strike</s>', '~strike~'],
  ])('imports %s as the released expansion', (input, expected) => {
    const result = importDocument(`*[A]: ${input}\n\nA\n`, { from: 'gfm' })
    expect(result.source).toBe(`*[A]: ${expected}\n\nA\n`)
    expect(render(result.document)).toBe(`<p><abbr title="${expected}">A</abbr></p>`)
    expect(result.diagnostics).toEqual([])
  })
})
