import { describe, expect, it } from 'vitest'
import { parse } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('Markdown list tightness after invisible blocks', () => {
  it.each([
    ['- %% c\n  para\n- %% d\n  more\n', '- para\n- more\n'],
    ['- %% c\n  para\n- Foo\n', '- para\n- Foo\n'],
    ['- %% c\n  ```\n  code\n  ```\n  para\n', '- ```\n  code\n  ```\n\n  para\n'],
  ])('exports %j', (source, expected) => {
    expect(toMarkdown(parse(source)).output).toBe(expected)
  })
})
