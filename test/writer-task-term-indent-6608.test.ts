import { expect, it } from 'vitest'
import { format, parse, treesEqual, write } from '../public/index.ts'

// carve#6608, C2-W-128: the task box and the item attributes widen no continuation line; only the descriptions of a
// description list opened behind them stand at its own column (C2-B-067).
it('writes the block after a term opened behind a task box at the content column of the item', () => {
  expect(format('- [ ] :: m\n q\n')).toBe('- [ ] :: m\n\n  q\n')
  expect(write(parse('- [ ] :: m\n q\n'))).toBe('- [ ] :: m\n\n  q\n')
})

it('keeps the descriptions behind the task box or the attributes and indents the later blocks to the item', () => {
  const cases: [string, string][] = [
    ['- [x] :: m\n      : d\n\n  q\n', '- [x] :: m\n      : d\n\n  q\n'],
    ['10. [ ] :: m\n        : d\n\n    ```\n    c\n    ```\n', '10. [ ] :: m\n        : d\n\n    ```\n    c\n    ```\n'],
    ['- - [ ] :: m\n\n        - y\n', '- - [ ] :: m\n\n    - y\n'],
    ['> - [ ] :: m\n>\n>       > z\n', '> - [ ] :: m\n>\n>   > z\n'],
    ['-{#x} :: m\n      : d\n\n      q\n', '-{#x} :: m\n      : d\n\n  q\n'],
  ]
  for (const [input, expected] of cases) {
    const output = format(input)
    expect(output).toBe(expected)
    expect(treesEqual(parse(output), parse(input))).toBe(true)
  }
})
