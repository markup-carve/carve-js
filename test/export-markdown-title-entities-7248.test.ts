import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('literal entity text in Markdown titles (carve#7248)', () => {
  it.each([
    ['![a](/i "a&#124;b")\n', '![a](/i "a&amp;#124;b")\n'],
    ['[a](/u "a&#124;b")\n', '[a](/u "a&amp;#124;b")\n'],
    ['[a](/u "a&amp;b")\n', '[a](/u "a&amp;amp;b")\n'],
    ['<https://x>{title="a&#124;b"}\n', '[https://x](https://x "a&amp;#124;b")\n'],
  ])('preserves %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })

  it('keeps the authored literal title through GFM reimport', () => {
    const exported = markdown('![a](/i "a&#124;b")\n')
    expect(importDocument(exported, { from: 'gfm' }).source).toContain('a&#124;b')
  })
})
