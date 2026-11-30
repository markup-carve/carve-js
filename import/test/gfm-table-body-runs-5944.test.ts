// carve-js#5944: a body row reads an even slash run before a pipe as the header row does (carve#7101).
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const gfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('GFM table body row slash runs', () => {
  it('drops one slash in a code span and an angle autolink under a plain header', () => {
    expect(gfm('| h | z |\n|---|---|\n| `a\\\\|b` | <https://e.com/a\\\\|b> |\n'))
      .toBe('|= h |= z |\n| `a\\|b` | [https://e.com/a\\\\\\|b](https://e.com/a\\%7Cb) |\n')
  })

  it('reads a body row as the same cells in the header row', () => {
    for (let count = 1; count <= 6; count++) {
      const run = '\\'.repeat(count)
      const cells = `| \`a${run}|b\` | [l](https://e.com/a${run}|b) | https://e.com/a${run}|b |`
      const header = gfm(`${cells}\n|---|---|---|\n`).split('\n')[0]!
      const body = gfm(`| h | h | h |\n|---|---|---|\n${cells}\n`).split('\n')[1]!
      expect(body, run).toBe(header.replaceAll('|= ', '| '))
    }
  })

  it('keeps the body row inside a list item and a quote', () => {
    expect(gfm('- | h | z |\n  |---|---|\n  | `a\\\\|b` | [l](https://e.com/a\\\\|b) |\n'))
      .toBe('- |= h |= z |\n  | `a\\|b` | [l](https://e.com/a%7Cb) |\n')
    expect(gfm('> | h | z |\n> |---|---|\n> | `a\\\\|b` | [l](https://e.com/a\\\\|b) |\n'))
      .toBe('> |= h |= z |\n> | `a\\|b` | [l](https://e.com/a%7Cb) |\n')
  })
})
