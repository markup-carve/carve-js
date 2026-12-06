import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it.each([
  '[![](u)]{.critic-comment}',
  '[![](u)]{.comment-start data-comment-id=x}[]{.comment-end data-comment-id=x}',
  '[*x*]{.critic-comment}',
])('places a Djot note after the surviving blocks around %j', span => {
  const input = `b[^q]\n\n[^q]: two\n\n${span}\n\na[^1]\n\np\n\n[^1]: one\n\nlast\n`
  const kept = span === '[*x*]{.critic-comment}' ? '{#x#}' : ''
  const expected = `b[^q]\n\n[^q]: two\n\n${kept === '' ? '' : `${kept}\n\n`}a[^1]\n\np\n\n[^1]: one\n\nlast\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe(expected)
})
