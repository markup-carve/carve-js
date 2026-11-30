import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { separateMathFromCode } from '../src/gfm-math-code.ts'
import { importDocument } from '../src/index.ts'

// Expected of carve-js#5935: math directly followed by a code span keeps 0.1.17's braced comment between them.
describe('carve-js#5935: math glued to a code span imports with a braced comment', () => {
  it.each(['markdown', 'gfm'] as const)('%s keeps both nodes', from => {
    const result = importDocument('$x$`c`\n', { from, math: true })
    expect(result.source).toBe('$`x`{%%}`c`\n')
    expect(result.diagnostics.filter(entry => entry.code === 'writer-refused')).toEqual([])
    expect(render(result.source)).toBe('<p><span class="math inline" role="math">\\(x\\)</span><code>c</code></p>')
  })

  it('separates display math and nested spans, and leaves spaced or reversed pairs alone', () => {
    const source = (input: string): string => importDocument(input, { from: 'gfm', math: true }).source
    expect(source('$$x$$`c`')).toBe('$$`x`{%%}`c`\n')
    expect(source('a *b $x$`c`* d')).toBe('a /b $`x`{%%}`c`/ d\n')
    expect(source('$x$ `c`')).toBe('$`x` `c`\n')
    expect(source('`c`$x$')).toBe('`c`$`x`\n')
  })

  it('separates a long run of pairs and walks a wide paragraph without spreading its children', () => {
    const pairs = Array.from({ length: 20000 }, () => [{ type: 'math' as const, display: false, value: 'x' },
      { type: 'code' as const, value: 'c' }]).flat()
    const paragraph = { type: 'paragraph' as const, children: pairs }
    separateMathFromCode([paragraph], true)
    expect(paragraph.children).toHaveLength(60000)
    const wide = { type: 'paragraph' as const, children: Array.from({ length: 200000 }, () => ({ type: 'text' as const, value: 'a' })) }
    expect(() => { separateMathFromCode([wide], true) }).not.toThrow()
  })
})
