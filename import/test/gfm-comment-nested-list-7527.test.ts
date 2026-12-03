import { describe, expect, it } from 'vitest'
import { format } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7527: a GFM comment after a nested list', () => {
  it('goes into the innermost last item', () => {
    expect(fromGfm('- a\n  - t\n\n<!-- tocstop -->\n\n# H\n')).toBe('- a\n  - t\n\n    %% tocstop\n\n= H\n')
  })

  it('keeps every comment without a loss, at each depth, column and spacing', () => {
    const comments = ['<!-- c -->', '<!-- c\nd -->', '<!-- c -->\n\n<!-- e -->', '<!-- c\nd -->\n\n<!-- e -->']
    for (const depth of [1, 2, 3, 4]) for (const loose of ['', '\n']) for (const gap of ['', '\n']) for (const comment of comments) {
      const items = Array.from({ length: depth }, (_, level) => `${'  '.repeat(level)}- x${level}\n${loose}`).join('')
      const input = `${items}${gap}${comment}\n\np\n`
      const result = importDocument(input, { from: 'gfm' })
      expect(result.diagnostics.filter(entry => entry.code === 'structure-unspellable'), input).toEqual([])
      expect(result.source.match(/%%%?\s+c/gu), input).toHaveLength(1)
      expect(format(result.source), input).toBe(result.source)
    }
  })

  it('keeps a quoted list loose whose blank line follows a nested list', () => {
    expect(fromGfm('> - a\n>   - t\n>\n> - z\n')).toBe('> - a\n>\n>   - t\n>\n> - z\n')
    expect(fromGfm('> - a\n>   - t\n>\n>\n> - z\n')).toBe('> - a\n>\n>   - t\n>\n> - z\n')
    expect(fromGfm('> - a\n>   - t\n>\n>     <!-- c -->\n>\n> - z\n')).toBe('> - a\n>\n>   - t\n>\n>     %% c\n>\n> - z\n')
    expect(fromGfm('> - a\n>   - t\n>\n> p\n')).toBe('> - a\n>   - t\n>\n> p\n')
  })
})
