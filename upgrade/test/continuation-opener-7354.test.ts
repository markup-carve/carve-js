import { describe, expect, it } from 'vitest'
import { canWriteUpgrade, upgrade } from '../src/index.ts'

// carve#7354: C2-B-119 lets a glued `:::name` interrupt a paragraph, so U-104 escapes it on a
// continuation line of a 0.1 paragraph too, not only on its first line.
describe('U-104 on a paragraph continuation line', () => {
  const cases: [string, string, string][] = [
    ['tight list item text', '- item\n  :::note\n  body\n  :::\n  tail\n', '- item\n  \\:::note\n  body\n  :::\n  tail\n'],
    ['list item with an empty div', '- x\n  :::e\n  :::\n\n  l\n', '- x\n  \\:::e\n  :::\n\n  l\n'],
    ['quote paragraph', '> quote\n> :::note\n> :::note\n> body\n> :::\n%%%\ntail\n',
      '> quote\n> \\:::note\n> \\:::note\n> body\n> :::\n%%%\ntail\n'],
    ['quote paragraph with a lazy line', '> quote\n> body\n> :::note\ntail\n> :::\n',
      '> quote\n> body\n> \\:::note\ntail\n> :::\n'],
    ['lazy line of a quote in a list', '- a\n\n  > m\n   :::e\n  :::\nl\n', '- a\n\n  > m\n   \\:::e\n  :::\nl\n'],
    ['paragraph at the top level', 'p\n:::note\nx\n', 'p\n\\:::note\nx\n'],
  ]
  for (const [name, source, output] of cases) {
    it(name, () => {
      const result = upgrade(source)
      expect(result.output).toBe(output)
      expect(canWriteUpgrade(result)).toBe(true)
      expect(result.records.some((record) => record.entry === 'U-104')).toBe(true)
    })
  }

  it('leaves a continuation line that does not interrupt in 0.2', () => {
    const result = upgrade('p\n:::[x]\ny\n')
    expect(result.records.some((record) => record.entry === 'U-104')).toBe(false)
  })
})

// A line block keeps a backslash literal in 0.2 (C2-B-123), so a bare run 0.1 read as text there
// takes the U-049 opener relength instead of an escape.
describe('U-049 around a colon run in a line block', () => {
  it('lengthens the line block opener past the text run', () => {
    const result = upgrade('::: |\n:: t\ntab\tgap\n%%\n\n::::\n')
    expect(result.output).toBe('::::: |\n:: t\ntab\tgap\n{%%}\n\n::::\n')
    expect(canWriteUpgrade(result)).toBe(true)
  })
})
