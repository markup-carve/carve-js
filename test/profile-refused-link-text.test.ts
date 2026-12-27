import { describe, expect, it } from 'vitest'
import { spoiler } from '../public/extensions.ts'
import { type LinkNode, parse, render, renderDiff, renderWithDiagnostics } from '../public/index.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { includes } from './support/includes.ts'

// Each node with its text in a link written as text, and its HTML under `comment` where that profile keeps it.
const NODES: [source: string, text: string, kept?: string][] = [
  ['![x](i.png)', '[img: x]'], ['[x]{.r}', 'x'], ['`<b>`{=html}', '<b>'], ['$`x`', 'x'],
  ['[^n]', '[^n]'], ['^[note]', 'note'], ['HTML', 'HTML'], ['[y ![z](z.png)](/v)', 'y [img: z]'], ['[y `<i>`{=html}](javascript:2)', 'y <i>'],
  ['`c`', 'c', '<code>c</code>'], [':color[red]', 'red', '<span class="ext-color">red</span>'],
  ['{=m=}', 'm', '<mark>m</mark>'], ['{+i+}', 'i', '<ins>i</ins>'], ['{-d-}', 'd', '<del>d</del>'],
  ['{^u^}', 'u', '<sup>u</sup>'], ['{,l,}', 'l', '<sub>l</sub>'],
  ['@bob', '@bob', '<span class="mention"><strong>@bob</strong></span>'],
]
const PLACES: [name: string, place: (content: string) => string][] = [
  ['a paragraph', (content) => content],
  ['a heading', (content) => `# ${content}`],
  ['a table cell', (content) => `|= h |\n| ${content} |`],
  ['a caption', (content) => `![p](p.png)\n^ ${content}`],
  ['a footnote', (content) => `q[^f]\n\n[^f]: ${content}`],
]
const PROFILES = ['comment', 'minimal', 'article', 'full'] as const
const document = (content: string): ReturnType<typeof parse> => parse(`${content}\n\n[^n]: N\n\n*[HTML]: Hyper\n`)
const escaped = (text: string): string => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const accepted = (text: string): string => `<p><a href="/u" rel="nofollow ugc">${text}</a></p>`

describe('the text of a refused link (C2-H-163, C2-H-165)', () => {
  it.each(NODES)('writes %s under the comment profile', (source, text, kept) => {
    const refused = `[a ${source}](javascript:1)`
    const inner = kept ?? escaped(text)
    for (const rawHtml of [true, false]) {
      const html = (content: string): string => render(document(content), { profile: 'comment', rawHtml })
      expect(html(refused)).toBe(`<p>a ${escaped(text)}</p>`)
      expect(html(`[b ${refused}](/u)`)).toBe(accepted(`b a ${inner}`))
      expect(html(`[c [b ${refused}](/v)](/u)`)).toBe(accepted(`c b a ${inner}`))
      expect(html(`[c [b ${refused}](javascript:3)](/u)`)).toBe(accepted(`c b a ${inner}`))
      expect(html(`[b ${refused}](/u) ${refused}`)).toBe(accepted(`b a ${inner}`).replace('</p>', ` a ${escaped(text)}</p>`))
    }
    const nested = document(`[b ${refused}](/u)`)
    expect(toPlainText(nested, { profile: 'comment' }).output).toBe(`b a ${text}\n`)
    expect(toMarkdown(nested, { profile: 'comment' }).output.replaceAll('\\', '')).toBe(`[b a ${text}](/u)\n`)
    expect(toAnsi(nested, { profile: 'comment' }).output).toContain(`b a ${text}\u001B[0m`)
  })

  it.each(PLACES)('writes the nodes as the link around it does in %s', (_name, place) => {
    for (const [source] of NODES) for (const profile of PROFILES) {
      const inside = document(place(`[b [a ${source}](javascript:1)](/u)`))
      const direct = document(place(`[b a ${source}](/u)`))
      for (const rawHtml of [true, false]) {
        expect(render(inside, { profile, rawHtml }), `${profile} ${source}`).toBe(render(direct, { profile, rawHtml }))
      }
      if (profile === 'comment') continue
      for (const write of [toMarkdown, toPlainText, toAnsi]) {
        expect(write(inside, { profile }).output, `${profile} ${source}`).toBe(write(direct, { profile }).output)
      }
    }
  })

  it('writes the text in an unresolved reference and in a link that a renderer adds', () => {
    expect(render(document('[b [a `<b>`{=html}](javascript:1)][zz]'), { profile: 'comment', rawHtml: true }))
      .toBe('<p>[b a &lt;b&gt;][zz]</p>')
    expect(render(':spoiler[a [![x](i.png) `<b>`{=html}](javascript:1)]', {
      profile: 'comment', rawHtml: true, extensions: spoiler().extensions, renderers: { 'carve.spoiler': { version: '1',
        render: (node, host) => host.inlines([{ type: 'link', href: '/u', children: node.children } as LinkNode]) } },
    })).toBe(accepted('a [img: x] &lt;b&gt;'))
  })

  it('escapes a bracket of the text inside a Markdown link label', () => {
    expect(toMarkdown(document('[a [b [^n]](javascript:1)](/u)'), { profile: 'comment' }).output).toBe('[a b \\[^n\\]](/u)\n')
    expect(toMarkdown(document('[b [^n]](javascript:1)'), { profile: 'comment' }).output).toBe('b [^n\\]\n')
  })

  it('reports nothing in the text of a reference to a heading that the profile takes out', () => {
    const codes = (source: string): string[] => renderWithDiagnostics(parse(source), { profile: 'comment' }).diagnostics
      .filter(({ code }) => code === 'profile-construct-degraded').map(({ message }) => message.replace(/^.*: /u, ''))
    expect(codes('[a [![x](i.png)](javascript:1)][h]\n\n# h')).toEqual(['heading.'])
    expect(codes('[a [![x](i.png)](javascript:1)][h]\n\n# h\n\n[h]: #h')).toEqual(['image.', 'heading.', 'link_reference_definition.'])
    expect(codes('[a [![x](i.png)](javascript:1)][h]\n\n# h\n\n[other]: #h')).toEqual(['heading.', 'link_reference_definition.'])
    expect(render('q[^f] [a [*b*](javascript:1)][h]\n\n[^f]: # h', { profile: 'comment' }))
      .toBe('<p>q[^f] <a href="#h" rel="nofollow ugc">a <strong>b</strong></a></p>')
    expect(codes('[a [![x](i.png)](javascript:1)](#h)\n\n# h')).toEqual(['image.', 'heading.'])
  })

  it('selects the definition of the reference in its own file, and the headings of a refused include', () => {
    const codes = (source: string, a: string): string[] => renderWithDiagnostics(source, { profile: 'comment', includes: includes({ a }) })
      .diagnostics.filter(({ code }) => code === 'profile-construct-degraded').map(({ message }) => message.replace(/^.*: /u, ''))
    const link = '[a [![x](i.png)](javascript:1)][h]'
    expect(codes(`${link}\n\n# h\n\n{{ a }}`, '[h]: /child')).toEqual(['heading.', 'include.'])
    expect(codes(`${link}\n\n{{ a }}`, 'q[^f]\n\n[^f]: # h')).toEqual(['include.'])
    expect(codes(`${link}\n\n# h\n\n{{ a }}\n\n[h]: /u`, 'q')).toEqual(['image.', 'heading.', 'include.', 'link_reference_definition.'])
  })

  it('leaves a note out of the caption of an unexpanded include', () => {
    expect(render(parse('{{ a.txt @code }}\n^ x^[note] y'), { profile: 'full' })).toContain('<p>{{ a.txt @code }}</p>\n<p>x y</p>')
  })

  it('writes the text of a cross-reference in the change view', () => {
    const [old, next] = ['one', 'two'].map((word) => parse(`[a [b </#h>](javascript:x)](/u) ${word}\n\n# h`))
    expect(renderDiff(old!, next!, { profile: 'comment' })).toBe('<p><a href="/u" rel="nofollow ugc">a b h</a> ' +
      '<del class="carve-diff">one</del><ins class="carve-diff">two</ins></p>\n<p># h</p>')
  })
})
