import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff } from '../public/index.ts'

const DEL = '<del class="carve-diff">'
const INS = '<ins class="carve-diff">'
const HOSTS: Record<string, (body: string) => string> = {
  item: (body) => `- ${body.replaceAll('\n', '\n  ')}\n`,
  'task item': (body) => `- [x] ${body.replaceAll('\n', '\n      ')}\n`,
  description: (body) => `:: a\n: ${body.replaceAll('\n', '\n  ')}\n`,
  quote: (body) => `> ${body.replaceAll('\n', '\n> ')}\n`,
}
const IMAGE = '![a](b.png)'

const diff = (before: string, after: string): string => renderDiff(parse(before), parse(after))
const text = (html: string): string => html.replaceAll(/<img[^>]*>/g, '[image]').replaceAll(/<[^>]*>|\s/g, '')
const without = (html: string, tag: 'ins' | 'del'): string =>
  html.replaceAll(new RegExp(`<${tag} class="carve-diff">[^]*?</${tag}>`, 'g'), '')

describe('renderDiff of a container with one paragraph on each side (carve#8833)', () => {
  it('marks a changed caption in its figure', () => {
    expect(diff(`- ${IMAGE}\n  ^ cap\n`, `- ${IMAGE}\n  ^ other\n`)).toBe(`<ul>
  <li>
    <figure>
      <img src="b.png" alt="a">
      <figcaption>${DEL}cap</del>${INS}other</ins></figcaption>
    </figure>
  </li>
</ul>`)
    expect(diff(`:: a\n: ${IMAGE}\n  ^ cap\n`, `:: a\n: ${IMAGE}\n  ^ other\n`)).toBe(`<dl>
  <dt>a</dt>
  <dd>
    <figure>
      <img src="b.png" alt="a">
      <figcaption>${DEL}cap</del>${INS}other</ins></figcaption>
    </figure>
  </dd>
</dl>`)
  })

  it('marks each caption in its own figure', () => {
    const captions = (html: string): string[] => [...html.matchAll(/<figcaption>(.*?)<\/figcaption>/g)].map((found) => found[1] ?? '')
    const changed = (old: string, next: string): string => `${DEL}${old}</del>${INS}${next}</ins>`
    expect(captions(diff(`> ${IMAGE}\n> ^ inner\n^ outer`, `> ${IMAGE}\n> ^ inner2\n^ outer`))).toEqual([changed('inner', 'inner2'), 'outer'])
    expect(captions(diff(`> - ${IMAGE}\n>   ^ in\n^ out`, `> - ${IMAGE}\n>   ^ inn\n^ outer`)))
      .toEqual([changed('in', 'inn'), changed('out', 'outer')])
  })

  it('finds the caption around a figcaption in its own raw HTML', () => {
    const quote = (word: string): string => `> q\n^ ${word} \`<figure><figcaption>\`{=html}in\`</figcaption></figure>\`{=html}`
    expect(renderDiff(parse(quote('a')), parse(quote('b')), { rawHtml: true })).toContain(
      `\n  <figcaption>${DEL}a</del>${INS}b</ins> <figure><figcaption>in</figcaption></figure></figcaption>\n</figure>`)
  })

  it('keeps the attributes of a lone image', () => {
    expect(diff('- {.k}\n  ![a](x)', '- {.k}\n  ![b](x)')).toBe(`<ul>
  <li>
    ${DEL}
      <img src="x" alt="a" class="k">
    </del>
    ${INS}
      <img src="x" alt="b" class="k">
    </ins>
  </li>
</ul>`)
  })

  it('compares a paragraph as a block when its attributes alone changed', () => {
    expect(diff('- {.k}\n  one\n', '- one\n')).toBe(`<ul>
  <li>${INS}one</ins>
    ${DEL}
      <p class="k">one</p>
    </del>
  </li>
</ul>`)
    expect(diff('> {.k}\n> one\n', '> one\n')).toBe(`<blockquote>
  ${DEL}
    <p class="k">one</p>
  </del>
  ${INS}
    <p>one</p>
  </ins>
</blockquote>`)
  })

  it.each(Object.entries(HOSTS))('shows both sides of every change in: %s', (_name, host) => {
    const bodies = [IMAGE, `${IMAGE}\n^ cap`, `${IMAGE}\n^ other *cap*`, `{.k}\n${IMAGE}\n^ cap`, `{.j}\n${IMAGE}\n^ other`,
      '![a](c.png)\n^ cap', 'one', 'two', '{.k}\none', '{.j}\none', '{.k}\ntwo', '{% c %}']
    for (const before of bodies.map(host)) for (const after of bodies.map(host)) {
      const html = diff(before, after)
      const [old, next] = [render(parse(before)), render(parse(after))]
      if (old === next) { expect(html).toBe(next); continue }
      expect(html, `${before} to ${after}`).toMatch(/class="carve-diff"/)
      expect(text(without(html, 'del')), `${before} to ${after}`).toBe(text(next))
      expect(text(without(html, 'ins')), `${before} to ${after}`).toBe(text(old))
    }
  })
})
