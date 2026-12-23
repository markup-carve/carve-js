import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/index.ts'

const image = (alt: string): string => `<figure>\n  <img src="u" alt="${alt}">\n  <figcaption>Caption</figcaption>\n</figure>`

describe('C2-B-197: a caption stands below the image the inline scan reads (carve#8560)', () => {
  it('leaves the caption text below a line that holds no image', () => {
    expect(render('![:a[^x[[ aa ]](u)\n^ Caption\n')).toBe('<p>![:a[^x<a href="u">[ aa ]</a>\n^ Caption</p>')
    expect(render('![[{k="]"}](u)\n^ Caption\n')).toBe('<p>![<a href="u">{k="]"}</a>\n^ Caption</p>')
    expect(render('![:a[b][c[ aa ]](u)\n^ Caption\n'))
      .toBe('<p>![<span class="ext-a">b</span><a href="u">c[ aa ]</a>\n^ Caption</p>')
    expect(render('![^[^[[^ aa]](u)\n^ Caption\n')).toContain('(u)\n^ Caption</p>')
  })

  it('takes the caption for one image with brackets in atoms of its alt text', () => {
    expect(render('![{k="]"} b](u)\n^ Caption\n')).toBe(image('{k=&quot;]&quot;} b'))
    expect(render('![:a[^]](u)\n^ Caption\n')).toBe(image(':a[^]'))
    expect(render('![{# [^ aa #}](u)\n^ Caption\n')).toBe(image('{# [^ aa #}'))
  })

  const alone = (line: string): boolean => {
    const inline = parse(`x ${line}\n\n[k]: /u\n`, { positions: false }).children[0]
    const [before, only, ...rest] = inline?.type === 'paragraph' ? inline.children : []
    return before?.type === 'text' && before.value === 'x ' && only?.type === 'image' && rest.length === 0
  }
  const isBlockImage = (line: string): boolean => {
    const block = parse(`${line}\n\n[k]: /u\n`, { positions: false }).children[0]
    return block?.type === 'paragraph' && block.role === 'image'
  }

  it('agrees with the inline scan on every tail', () => {
    const pieces = ['', 'u', '(', ')', ' ', '"t"', '\\', '\\)', '%%', '%', '[', ']', '`', '{.c}', '<', 'k', '\'t\'']
    const tails = pieces.flatMap((first) => pieces.flatMap((second) => pieces.map((third) => first + second + third)))
      .flatMap((tail) => [`(${tail})`, `[${tail}]`])
    const wrong = ['a', '[a]', ''].flatMap((alt) => tails.map((tail) => `![${alt}]${tail}`))
      .filter((line) => isBlockImage(line) !== alone(line))
    expect(wrong).toEqual([])
  })

  it('agrees with the inline scan on every short alt text', () => {
    const pieces = ['a', '[', ']', '^[', '[^', ':a[', '![', '{k="]"}', '{#', '#}', '{%', '%}', '`', '\\', '<', '</#a]>', '%%', '[x](v)', '{.c}']
    const wrong: string[] = []
    for (const first of pieces) for (const second of pieces) for (const third of pieces) {
      const line = `![${first}${second}${third}](u)`
      if (isBlockImage(line) !== alone(line)) wrong.push(line)
    }
    expect(wrong).toEqual([])
  })
})
