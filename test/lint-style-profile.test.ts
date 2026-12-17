import { expect, it } from 'vitest'
import { lint } from '../lint/lint.ts'

const controls = {
  'block-opener-overindented': '  = Heading',
  'fence-closer-indented': '```js\na\n  ```',
  'figure-group-single-panel': '::: figure\n| a |\n:::',
  'heading-marker-mixed': '= A\n\n# B',
  'list-item-block-overindented': '- a\n\n    > b',
  'plus-attach': '- +\ntext',
  'slash-emphasis-across-lines': 'A /very\nlong/ phrase',
  'table-column-arity': '{aligns=left}\n| a | b |',
}

for (const [id, input] of Object.entries(controls)) {
  it(`${id} requires explicit selection even in upgrade mode`, () => {
    expect(lint(input).some(d => d.code === id)).toBe(false)
    expect(lint(input, { upgrade: true }).some(d => d.code === id)).toBe(false)
    expect(lint(input, { rules: { [id]: 'on' } }).some(d => d.code === id)).toBe(true)
  })
}

it('counts slots across inline siblings and keeps real attributes outside placeholders', () => {
  const input = 'Page {first} *of* {last}, {{.template}} and {.class}.\n\nNext {single}.'
  const ranges = lint(input).filter(d => d.code === 'unattached-inline-attribute')
    .map(d => input.slice(d.range?.startOffset, d.range?.endOffset))
  expect(ranges).toEqual(['{.class}', '{single}'])
})
