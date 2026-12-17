import { detailsExtension } from '../src/extensions/standard/details.ts'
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

it('requires a conflicting head mark even inside an unresolved extension slot', () => {
  const input = '::: details\n{aligns=left}\n| a |\n:::\n'
  expect(lint(input, { extensions: [detailsExtension] }).some(d => d.code === 'table-column-overlap')).toBe(false)
})

it('excludes protected slashes independently of other rules', () => {
  for (const input of ['*.NET `docs/`*', '*.NET {/em/}*', '*.NET {/oops*', '*.NET /}*', '*.NET [docs](/guide)*']) {
    const found = lint(input, { rules: { 'block-marker-as-text': 'off', 'inline-attribute-as-text': 'off' } })
    expect(found.some(d => d.code === 'glob-shaped-strong')).toBe(false)
  }
})

it('balances templates across siblings and counts only real bare slots', () => {
  for (const [input, count] of [
    ['Use {{ {title="See {.red} here"} }}', 0],
    ['Page {_page} of {total}', 0],
    ['= Hello {{ x *and {.test}* }}', 0],
    ['A {{ *bold* {.cl} }}.', 0],
    ['Use {title="{x}"} and {only} here.', 2],
    ['Page {page} of {pages}{{suffix}}.', 0],
  ] as const) {
    expect(lint(input).filter(d => d.code === 'unattached-inline-attribute'), input).toHaveLength(count)
  }
})

it('keeps the complete glued attribute range before a balanced template', () => {
  const input = 'Hi {.x}{.y}{{name}}'
  const ranges = lint(input).filter(d => d.code === 'unattached-inline-attribute')
    .map(d => input.slice(d.range?.startOffset, d.range?.endOffset))
  expect(ranges).toEqual(['{.x}{.y}'])
})

it('keeps visible slashes next to escaped braces', () => {
  expect(lint('*.js src/\\}*').some(d => d.code === 'glob-shaped-strong')).toBe(true)
})

it('keeps the assignment outside a template and ignores the inner slot', () => {
  const found = lint('Use {href={{url}}} here.').filter(d => d.code === 'unattached-inline-attribute')
  expect(found.map(d => d.range?.startOffset)).toEqual([4])
})
