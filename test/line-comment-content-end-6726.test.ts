// C2-A-151: a line comment that ends its content holds the spaces and tabs that end the content, also where a bracket, a
// quote or a line ending of the block follows (carve-js#6726).
import { expect, it } from 'vitest'
import { type Node, parse } from '../src/index.ts'

function comment(source: string): string | undefined {
  let found: string | undefined
  JSON.stringify(parse(source), (_key, value: Node) => {
    if (value?.type === 'comment' && value.pos !== undefined) found = source.slice(value.pos.startOffset, value.pos.endOffset)
    return value
  })
  return found
}

it.each([
  ['::foo[a %% b ]', '%% b '],
  ['::foo[a %% b\t ]{.x}', '%% b\t '],
  ['::foo[ %% ]', ' %% '.slice(1)],
  ['::: note "a %% b "\n:::\n', '%% b '],
  ['{$x}: a %% b \n', '%% b '],
  ['= a %% b \n', '%% b '],
  ['| a %% b | c |\n', '%% b'],
])('places the comment of %j', (source, text) => {
  expect(comment(source)?.trimStart()).toBe(text)
})
