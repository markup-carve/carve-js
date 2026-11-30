import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const source = (input: string, from: 'markdown' | 'gfm', math = true): string =>
  importDocument(input, { from, math }).source

// Expected of carve#7155: the dollar rules of 0.1.17 markdownToCarve with math on.
describe('carve#7155: opt-in dollar math follows the 0.1 rules', () => {
  it.each(['markdown', 'gfm'] as const)('%s reads the ticket reproduction as 0.1 did', from => {
    const input = 'costs $5 and $6 today\n\ninline $$a+b$$ here\n\ngitlab $`x`$ form\n'
    const result = source(input, from)
    expect(result).toBe('costs $5 and $6 today\n\ninline $$`a+b` here\n\ngitlab $`x` form\n')
    expect(render(result)).toBe('<p>costs $5 and $6 today</p>\n'
      + '<p>inline <span class="math display" role="math">\\[a+b\\]</span> here</p>\n'
      + '<p>gitlab <span class="math inline" role="math">\\(x\\)</span> form</p>')
  })

  it.each(['markdown', 'gfm'] as const)('%s leaves every dollar literal with math off', from => {
    for (const input of ['costs $5 and $6 today', 'inline $$a+b$$ here', 'value $a+b$ here']) {
      expect(source(input, from, false), input).toBe(`${input}\n`)
    }
  })

  it('needs a non-space body edge and no digit after the closer', () => {
    expect(source('a $ x$ b', 'gfm')).toBe('a $ x$ b\n')
    expect(source('a $x $ b', 'gfm')).toBe('a $x $ b\n')
    expect(source('$x$5', 'gfm')).toBe('$x$5\n')
    expect(source('$5-$10', 'gfm')).toBe('$5-$10\n')
    expect(source('price $5, tax $3', 'gfm')).toBe('price $5, tax $3\n')
    expect(source('a $x$, b', 'gfm')).toBe('a $`x`, b\n')
  })

  it('keeps a bare number pair literal and lets no closer reopen', () => {
    expect(source('$3.50$ ok', 'gfm')).toBe('$3.50$ ok\n')
    expect(source('$5$x$', 'gfm')).toBe('$5$x$\n')
  })

  it('hides dollars in escapes and code spans, and reads a lone code span as its content', () => {
    expect(source('\\$x$ and $y$', 'gfm')).toBe('$x$ and $`y`\n')
    expect(source('$a\\$b$', 'gfm')).toBe('$`a\\$b`\n')
    expect(source('a $` x `$ b', 'gfm')).toBe('a $`x` b\n')
    expect(source('$$`x`$$', 'gfm')).toBe('$$`x`\n')
    expect(source('`$a$`', 'gfm')).toBe('`$a$`\n')
  })

  it('reads display math across lines of one paragraph and never across a blank line', () => {
    expect(source('$$a\nb$$', 'gfm')).toBe('$$`a\nb`\n')
    expect(source('> $$\n> x\n> $$\n', 'gfm')).toBe('> $$`x`\n')
    expect(source('$$\nfoo\n', 'gfm')).toBe('$$\nfoo\n')
    expect(source('$$\nx\n\ny\n$$\n', 'gfm')).toBe('$$\nx\n\ny\n$$\n')
    expect(source('$$\na$b\n$$\n', 'gfm')).toBe('$$\na$b\n$$\n')
  })
})
