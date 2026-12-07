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

it.each(['[:smile:]{.critic-comment}', '[\u00a0]{.critic-comment}', '[\n]{.critic-comment}',
  '[![x][ ]]{.critic-comment}'])(
  'keeps text-producing Djot leaf %j ahead of its note', span => {
    const source = importDocument(`b[^q]\n\n${span}\n\n[^q]: two\n\np\n`, { from: 'djot' }).source
    expect(source.indexOf('{#')).toBeGreaterThan(source.indexOf('b[^q]'))
    expect(source.indexOf('[^q]: two')).toBeGreaterThan(source.indexOf('{#'))
  },
)

it.each([
  ['[\\\n]{.critic-comment}', false],
  ['[\\\n\\\n]{.critic-comment}', true],
  ['[\\\n]{.comment-start data-comment-id=x}[]{.comment-end data-comment-id=x}', true],
])('places a note after a break-only comment when it survives: %j', (span, kept) => {
  const source = importDocument(`b[^q]\n\n${span}\n\n[^q]: two\n\np\n`, { from: 'djot' }).source
  if (kept) expect(source.indexOf('[^q]: two')).toBeGreaterThan(source.indexOf('{#'))
  else expect(source).not.toContain('{#')
})

it.each([
  ['[ ]{.critic-comment}', '{# #}'],
  ['[`x`]{.critic-comment}', '{#x#}'],
  ['[$`x`]{.critic-comment}', '{#\\(x\\)#}'],
])('keeps a Djot comment span with text from %j ahead of its note', (span, kept) => {
  const input = `b[^q]\n\n${span}\n\n[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe(`b[^q]\n\n${kept}\n\n[^q]: two\n\np\n`)
})

it.each([
  ['[![x][foo\\]bar]]{.critic-comment}', '{#![x][foo]bar]#}'],
  ['[[![](u)][ ]]{.critic-comment}', '{#[][ ]#}'],
  ['[[![](u)][ ]]{.comment-start data-comment-id=x}[]{.comment-end data-comment-id=x}', '{#[][ ]#}'],
  ['[![][ ]]{.critic-comment}\n\n[ ]: javascript:foo', ''],
  ['[\\\n![](u)]{.critic-comment}', '{#\n#}'],
])('places a note by rendered comment content for %j', (span, kept) => {
  const input = `b[^q]\n\n${span}\n\n[^q]: two\n\np\n`
  const expected = `b[^q]\n\n${kept === '' ? '' : `${kept}\n\n`}[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source).toBe(expected)
})

it.each([
  '[[][{=a=}]]{.critic-comment}',
  '[[][{=a=}]]{.comment-start data-comment-id=x}[]{.comment-end data-comment-id=x}',
])('places a note after a repaired unresolved link in %j', span => {
  const input = `# a\n\nb[^q]\n\n${span}\n\n[^q]: two\n\np\n`
  expect(importDocument(input, { from: 'djot' }).source)
    .toBe('= a\n\nb[^q]\n\n{#[][{=a=}]#}\n\n[^q]: two\n\np\n')
})
