import { describe, expect, it } from 'vitest'
import { format, render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7096: GFM HTML comments', () => {
  it('ports the 0.1 list-boundary assertion', () => {
    // test/a-markdown-comment-that-ends-a-list-keeps-the-lists-apart.test.ts
    const source = fromGfm('- a\n<!-- c -->\n- b\n')
    expect(source).toBe('- a\n\n  %% c\n\n\n\n- b\n')
    expect(render(source)).toBe('<ul>\n  <li>a</li>\n</ul>\n<ul>\n  <li>b</li>\n</ul>')
    expect(format(source)).toBe(source)
  })

  it('keeps 1,000 comments invisible across list boundaries and item columns', () => {
    for (let index = 0; index < 1000; index++) {
      const nested = index % 2 === 1
      const input = `- a${index}\n${nested ? '  ' : ''}<!-- c${index} -->\n- b${index}\n`
      const source = fromGfm(input)
      const gap = nested ? '' : '\n\n\n'
      expect(source, input).toBe(`- a${index}\n\n  %% c${index}\n${gap}- b${index}\n`)
      expect(render(source), input).not.toContain(`c${index}`)
    }
  })
})
