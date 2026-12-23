import { describe, expect, it } from 'vitest'
import { format, parse, write } from '../src/index.ts'

describe('a pair over a line that starts with an escaped list marker (carve#8557)', () => {
  it.each([
    '- *a\n  \\- b*\n  \\- c\n',
    '- /a\n  \\- b/\n  \\- c\n',
    '[^a]: *a\n  \\- b*\n  \\- c\n',
    '- *a\n  1\\. b*\n  1\\. c\n',
    // The content holds the mark where it could pair, so C2-W-069 asks for the braced form.
    '- {*a\n  \\- b \\*c*}\n  \\- c\n',
  ])('keeps the form of %j', (source) => {
    expect(format(source)).toBe(source)
    expect(write(parse(source))).toBe(source)
  })
})
