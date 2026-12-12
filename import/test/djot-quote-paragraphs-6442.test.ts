import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('keeps two paragraphs in a task item quote after an empty code block', () => {
  const input = '- [ ] > - ```\n  >   code\n  >   ```\n  >\n  > p\nlazy\n'
  expect(importDocument(input, { from: 'djot' }).source)
    .toBe('- [ ] > - ```\n  >   ```\n  >\n  > code\n  >\n  > p\n  > lazy\n')
})
