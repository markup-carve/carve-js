import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source)).output

describe('Markdown that reads back as the tree (carve-js#6590)', () => {
  it.each([
    ['\\![foo](/url "t")\n', '\\![foo](/url "t")\n'],
    ['a\\![b](/u)\n', 'a\\![b](/u)\n'],
    ['a \\\\\\![b](/u)\n', 'a \\\\\\![b](/u)\n'],
    ['a\\! [b](/u)\n', 'a! [b](/u)\n'],
    ['- Foo\n- ***\n', '- Foo\n- ***\n'],
    ['1. ***\n', '1. ---\n'],
    ['[a](/bar\\/)\n', '[a](/bar\\\\/)\n'],
    ['[a](foo\\bar)\n', '[a](foo\\bar)\n'],
    ['[a](a\\_b)\n', '[a](a\\\\_b)\n'],
    ['1. ```\n   foo\n   ```\n\n   bar\n', '1. ```\n   foo\n   ```\n\n   bar\n'],
    ['- foo\n\n  ```\n  bar\n  ```\n', '- foo\n  ```\n  bar\n  ```\n'],
    ['- ```\n  a\n  ```\n\n  {% c %}\n- ```\n  b\n  ```\n', '- ```\n  a\n  ```\n- ```\n  b\n  ```\n'],
    ['- {{ a.crv }}\n  ```\n  x\n  ```\n  para\n', '- {{ a.crv }}\n  ```\n  x\n  ```\n  para\n'],
  ])('writes %j', (source, expected) => {
    expect(markdown(source)).toBe(expected)
  })
})
