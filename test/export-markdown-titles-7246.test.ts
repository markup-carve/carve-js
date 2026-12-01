import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('effective Markdown link titles (carve#7246)', () => {
  it.each([
    ['[a][r]\n\n[r]: /u {title="T"}\n', '[a](/u "T")\n'],
    ['![a][r]\n\n[r]: /u {title="T"}\n', '![a](/u "T")\n'],
    ['<https://x>{title="T"}\n', '[https://x](https://x "T")\n'],
    ['<https://x>{title=""}\n', '[https://x](https://x "")\n'],
    ['<a@b.c>{title="T"}\n', '[a@b.c](mailto:a@b.c "T")\n'],
  ])('writes the effective title for %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
