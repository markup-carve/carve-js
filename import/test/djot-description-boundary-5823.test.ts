import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

// Port of 0.1 test/a-djot-unclosed-code-in-a-hosted-definition-imports.test.ts (carve-js#4357).
const hostedDescriptions = [
  '- : `A\n\n    B`\n\n    desc',
  '- : `A\n\n    B`\n\n    `d\n    e`',
  '> - : `A\n>\n>     B`\n>\n>     desc',
  '1. : `A\n\n     B`\n\n     desc',
  '::: box\n- : `A\n\n    B`\n\n    desc\n:::',
]

describe('carve-js#5823: Djot definitions keep their paragraph boundaries', () => {
  it.each(hostedDescriptions)('imports separate description paragraphs: %j', input => {
    const result = importDocument(input, { from: 'djot' })
    const output = render(result.source)
    expect(output).toMatch(/<dt><code>A<\/code><\/dt>/u)
    expect(output).toMatch(/<dd>\s*<p>B`<\/p>\s*<p>/u)
    expect(result.diagnostics).toEqual([])
  })

  it('renders the ruled reproduction with two paragraphs', () => {
    const input = hostedDescriptions[0]!
    const output = render(importDocument(input, { from: 'djot' }).source)
    expect(output).toBe('<ul>\n  <li>\n    <dl>\n      <dt><code>A</code></dt>\n'
      + '      <dd>\n        <p>B`</p>\n        <p>desc</p>\n      </dd>\n    </dl>\n  </li>\n</ul>')
  })

  it('keeps paired empty Djot code empty while preserving surrounding paragraph boundaries', () => {
    expect(importDocument('``', { from: 'djot' }).source).toBe('\n')
    const input = '- : a\n\n    B``\n\n    desc'
    const output = render(importDocument(input, { from: 'djot' }).source)
    expect(output).toMatch(/<dd>\s*<p>B<\/p>\s*<p>desc<\/p>/u)
  })

  it('does not let code in a footnote shift the description code match', () => {
    const input = '[^a]: ``\n\n- : `A\n\n    B`\n\n    desc\n\nx[^a]\n'
    const output = render(importDocument(input, { from: 'djot' }).source)
    expect(output).toMatch(/<dd>\s*<p>B`<\/p>\s*<p>desc<\/p>/u)
  })

  it('keeps paired table code when a later caption has an unmatched backtick', () => {
    const input = '| `x` |\n| --- |\n| y |\n^ `'
    const output = render(importDocument(input, { from: 'djot' }).source)
    expect(output).toContain('<td><code>x</code></td>')
    expect(output).toContain('<caption>`</caption>')
  })

  it('keeps the same content when construct records are requested', () => {
    for (const input of [hostedDescriptions[0]!, 'a `']) {
      expect(importDocument(input, { from: 'djot', constructs: true }).source)
        .toBe(importDocument(input, { from: 'djot' }).source)
    }
  })
})
