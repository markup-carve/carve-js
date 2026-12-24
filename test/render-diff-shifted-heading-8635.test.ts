import { expect, it } from 'vitest'
import { parse, renderDiff } from '../src/index.ts'

const diff = (before: string, after: string): string =>
  renderDiff(parse(before), parse(after), { headingShift: 1, rawHtml: true })

it('keeps the soft-break line of a heading below level six unindented (C2-H-005, C2-H-021)', () => {
  expect(diff('p\n', '====== New\n       *b*\n')).toBe(`<del class="carve-diff">
  <p>p</p>
</del>
<section id="New-b">
  <ins class="carve-diff">
    <div role="heading" aria-level="7">New
<strong>b</strong></div>
  </ins>
</section>`)
})

it.each(['', '</div>'])('still indents the lines behind such a heading with a raw div in it, closed by %j', (close) => {
  const raw = close === '' ? '' : `\`${close}\`{=html}`
  expect(diff('> p\n', `> ====== \`<div>\`{=html}y${raw} z\n>        *b*\n`)).toContain(`<strong>b</strong></div>
  </ins>
</blockquote>`)
})

it('indents the blocks of a div with an authored heading role', () => {
  expect(diff('p\n', '{role=heading}\n:::\na\n\n*b*\n:::\n')).toContain(`
  <div role="heading">
    <p>a</p>
    <p><strong>b</strong></p>
  </div>`)
})

it('ends the heading behind a raw heading div in it', () => {
  expect(diff('p\n', '====== `<div role="heading">y</div>`{=html}\n')).toMatch(/^ {2}<\/ins>$/m)
})

it('keeps the lines of a heading whose first and last lines write nothing (carve#8682)', () => {
  expect(diff('p\n', '====== `x`{=tex}\n       *b*\n       `y`{=tex}\n')).toContain(`
    <div role="heading" aria-level="7">
<strong>b</strong>
</div>
`)
})

it('reads a line that leads with an em space as text (carve#8682)', () => {
  expect(diff('p\n', '====== a `<div>y</div>`{=html}\n       \u2003*b*\n')).toContain('</div>\n\u2003<strong>b</strong></div>\n')
})

it('indents a div with the attributes of such a heading that holds a raw block', () => {
  expect(diff('p\n', '{role=heading aria-level=7}\n:::\n``` =html\n<p>x</p>\n```\n:::\n'))
    .toContain('\n  <div role="heading" aria-level="7">\n  <p>x</p>\n  </div>\n')
})

it('indents an empty div with the attributes of such a heading', () => {
  expect(diff('p\n', '{role=heading aria-level=7}\n:::\n:::\n')).toContain('\n  <div role="heading" aria-level="7">\n\n  </div>\n')
})
