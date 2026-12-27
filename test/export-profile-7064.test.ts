// Ports carve-rs 0.1.14 tests/profiles.rs::applies_to_non_html_renderers_too.
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

describe('export profiles (carve#7064)', () => {
  it.each([
    ['Markdown/GFM', toMarkdown],
    ['plain', toPlainText],
    ['ANSI', toAnsi],
  ] as const)('keeps source punctuation in %s when typography is disabled', (_target, write) => {
    const source = 'a --- b -- c... "d" \'e\'\n'
    const tree = parse(source)
    expect(write(tree, { profile: 'minimal', smartTypography: false }).output).toBe(source)
    expect(write(tree, { profile: 'full', smartTypography: false }).output).toBe(source)
    expect(write(tree, { profile: 'minimal' }).output).not.toBe(source)
  })

  it('keeps source punctuation inside a degraded heading and denied link label', () => {
    const heading = parse('= a --- b\n')
    expect(toPlainText(heading, { profile: 'minimal', smartTypography: false }).output).toBe('# a --- b\n')
    const link = parse('[a --- b](javascript:foo)\n')
    expect(toPlainText(link, { profile: 'comment', smartTypography: false }).output).toBe('a --- b\n')
  })

  it.each([
    ['*a.*[/b/](javascript:1)', '<strong>a.</strong>b\n'],
    ['/a./[](javascript:1)c', '<em>a.</em>c\n'],
    ['*a.*[!](javascript:1)', '**a.**!\n'],
    ['*a.*[b](/u)', '**a.**[b](/u)\n'],
  ])('closes a mark in front of the text of a refused link in %s', (source, expected) => {
    expect(toMarkdown(parse(source), { profile: 'comment' }).output).toBe(expected)
  })

  it('writes the visible text of a refused autolink in Markdown (C2-H-163)', () => {
    const run = (source: string, deny = ['javascript']) => toMarkdown(parse(source), { profile: 'comment', urlPolicy: { deny } })
    expect(run('<javascript:2>').output).toBe('javascript:2\n')
    expect(run('<javascript:2>').diagnostics.map(({ code }) => code)).toEqual(['destination-denied'])
    expect(run('*a.*<javascript:b*c*>').output).toBe('<strong>a.</strong>javascript:b\\*c\\*\n')
    expect(run('<https://a.b>', ['https']).output).toBe('https\\://a.b\n')
    expect(toMarkdown(parse('<javascript:2>'), { profile: 'article' }).output).toBe('[javascript:2]()\n')
  })

  it.each([
    ['<https:/>/example.com', 'https\\://example.com\n'],
    ['<https:/>[/example.com](javascript:1)', 'https\\://example.com\n'],
    ['[<https:/>](javascript:1)/example.com', 'https\\://example.com\n'],
    ['<https:/>:kbd[/example.com]', 'https\\://example.com\n'],
    ['<https:/>{% c %}/example.com', 'https\\://example.com\n'],
    ['*<https:/>/example.com*', '**https\\://example.com**\n'],
    ['[<https:/>/example.com][nope]', '[https\\://example.com\\][nope\\]\n'],
    ['[a](/u)<https:/>/example.com', '[a](/u)https\\://example.com\n'],
    ['h<ttps://e.co>', 'https\\://e.co\n'],
    ['<mailto:a@b>.co', 'mailto:a<!---->@b.co\n'],
    ['_<mailto:a@b>.co_', '\\_mailto:a<!---->@b.co\\_\n'],
    ['foo@ex<ample.co:x>', 'foo<!---->@example.co:x\n'],
    ['<https:/>`/example.com`', 'https:/`/example.com`\n'],
  ])('keeps a refused autolink and the text beside it from one address in %s', (source, expected) => {
    expect(toMarkdown(parse(source), { profile: 'comment', urlPolicy: { deny: ['https', 'mailto', 'ample.co', 'ttps', 'javascript'] } }).output)
      .toBe(expected)
  })

  it.each([
    ['_see <https://x/foo_>', '\\_see https\\://x/foo\\_\n'],
    ['<https://x/_foo> a_', 'https\\://x/\\_foo a\\_\n'],
    ['_see [a_](javascript:1)', '\\_see a\\_\n'],
    ['_see *b <https://x/foo_>*', '\\_see **b https\\://x/foo\\_**\n'],
    ['[_see <https://x/foo_>](/u)', '[\\_see https://x/foo\\_](/u)\n'],
    ['see <https://x/foo_>', 'see https\\://x/foo_\n'],
  ])('keeps the underscores of a refused autolink and of the text beside it in %s', (source, expected) => {
    expect(toMarkdown(parse(source), { profile: 'comment', urlPolicy: { deny: ['https', 'javascript'] } }).output).toBe(expected)
  })

  it.each([
    ['<<https:foo>>', '\\<https:foo>\n'],
    ['[<](javascript:1)<https:foo>>', '\\<https:foo>\n'],
    ['<{% c %}<https:foo>>', '\\<https:foo>\n'],
    ['<:kbd[<https:foo>]>', '\\<https:foo>\n'],
    ['<*<https:foo>*>', '<**https:foo**>\n'],
    ['<[a href=https:foo](javascript:1)>', '\\<a href=https:foo>\n'],
    ['<[1a@b](javascript:1)>', '\\<1a@b>\n'],
    ['\\<1[a@b](javascript:1)>', '\\<1a@b>\n'],
    ['[<<https:foo>>](/u)', '[\\<https:foo>](/u)\n'],
    ['[[<foo@ex.co>][w]](/u)', '[\\[foo@ex.co\\]\\[w\\]](/u)\n'],
    ['foo&[commat;](javascript:1)example.com', 'foo\\&commat;example.com\n'],
    ['[foo@ex](javascript:1)<ample.co:x>', 'foo<!---->@example.co:x\n'],
    ['[`foo@ex`](javascript:1)<ample.co:x>', 'foo<!---->@example.co:x\n'],
    ['[{*foo*}@ex](javascript:1)<ample.co:x>', 'foo<!---->@example.co:x\n'],
    ['[`foo@ex`][r]<ample.co:x>\n\n[r]: javascript:1', 'foo<!---->@example.co:x\n'],
    ['foo@ex[`ample.co`](javascript:1)', 'foo<!---->@example.co\n'],
    ['[`https:/`](javascript:1)[`/example.com`](javascript:1)', 'https\\://example.com\n'],
    ['[`www`](javascript:1)[`.example.com`](javascript:1)', 'www\\.example.com\n'],
    ['[WWW.example.com](https://example.com)', 'WWW\\.example.com\n'],
    ['foo@[`.ample.co`](javascript:1)', 'foo<!---->@.ample.co\n'],
    ['<foo@ex.co>[`._`](javascript:1)', 'foo<!---->@ex.co._\n'],
    ['_<foo@ex.co>._', '\\_foo<!---->@ex.co.\\_\n'],
    [':kbd[<foo@ex.co>:kbd[_[`x`](/u)_]]', 'foo<!---->@ex.co\\_[`x`](/u)\\_\n'],
  ])('leaves no link to a denied destination after an import of the Markdown for %s', (source, expected) => {
    const deny = ['https', 'mailto', 'ample.co', 'javascript']
    const { output } = toMarkdown(parse(source), { profile: 'comment', urlPolicy: { deny } })
    expect(output).toBe(expected)
    expect(render(importDocument(output, { from: 'gfm' }).source)).not.toMatch(/<a (?!href="\/u")/u)
  })

  it.each(['article', 'full'] as const)('leaves an autolink in link text as text under the %s profile', (profile) => {
    const { output } = toMarkdown(parse('[<<javascript:foo>>](/u)'), { profile })
    expect(output).toBe('[\\<javascript:foo>](/u)\n')
  })

  it('keeps five punctuation forms across 500 inline and column variants in every export', () => {
    const marks = ['---', '--', '...', '"word"', "'word'"]
    const wrap = [
      (text: string) => `${text}\n`,
      (text: string) => `*${text}*\n`,
      (text: string) => `**${text}**\n`,
      (text: string) => `prefix *${text}* suffix\n`,
      (text: string) => `prefix ${text} suffix\n`,
    ]
    let variants = 0
    for (const mark of marks) for (const container of wrap) for (let shift = 1; shift <= 20; shift++) {
      const tree = parse(container(`${'a'.repeat(shift)} ${mark} b`))
      for (const write of [toMarkdown, toPlainText, toAnsi]) {
        expect(write(tree, { profile: 'minimal', smartTypography: false }).output).toContain(mark)
      }
      variants++
    }
    expect(variants).toBe(500)
  })

  it('degrades an image in the export view and reports its original path', () => {
    const tree = parse('![a](x.png)\n')
    const before = JSON.stringify(tree)
    const plain = toPlainText(tree, { profile: 'minimal' })
    expect(plain.output).toBe('[img: a]\n')
    expect(plain.diagnostics).toMatchObject([{ code: 'profile-construct-degraded', path: '/children/0/children/0' }])
    expect(toPlainText(tree, { profile: 'full' }).output).toBe('a\n')
    expect(toAnsi(tree, { profile: 'minimal' }).output).toBe('[img: a]\n')
    expect(toMarkdown(tree, { profile: 'minimal' }).output).toContain('img: a')
    expect(JSON.stringify(tree)).toBe(before)
  })

  it('applies the same profile rule around 500 image contexts', () => {
    let cases = 0
    for (let prefix = 0; prefix < 10; prefix++) {
      for (let alt = 0; alt < 10; alt++) {
        for (let suffix = 0; suffix < 5; suffix++) {
          const source = `p${prefix} ![a${alt}](x.png) s${suffix}\n`
          const tree = parse(source)
          const expected = `p${prefix} [img: a${alt}] s${suffix}\n`
          expect(toPlainText(tree, { profile: 'minimal' }).output).toBe(expected)
          expect(render(source, { profile: 'minimal' })).toBe(`<p>${expected.trimEnd()}</p>`)
          cases++
        }
      }
    }
    expect(cases).toBe(500)
  })

  it('shifts a heading before writing its degraded Markdown text', () => {
    const source = '= Title\n'
    expect(render(source, { profile: 'minimal', headingShift: 2 })).toBe('<p>### Title</p>')
    expect(toMarkdown(parse(source), { profile: 'minimal', headingShift: 2 }).output).toBe('\\### Title\n')
  })

  it('omits definitions whose only reference the profile degraded', () => {
    const tree = parse('A [^n].\n\n[^n]: note\n')
    for (const write of [toMarkdown, toPlainText, toAnsi]) {
      const result = write(tree, { profile: 'minimal' })
      expect(result.output).not.toContain('note')
      expect(result.diagnostics.map((entry) => entry.code)).toContain('profile-construct-degraded')
    }
  })

  it('writes a denied comment-profile link as label text in every target', () => {
    const source = '[bad](javascript:alert(1))\n'
    const tree = parse(source)
    expect(render(source, { profile: 'comment' })).toBe('<p>bad</p>')
    for (const write of [toMarkdown, toPlainText, toAnsi]) {
      const result = write(tree, { profile: 'comment' })
      expect(result.output).toBe('bad\n')
      expect(result.diagnostics.map((entry) => entry.code)).toContain('destination-denied')
    }
  })

  it('does not write frontmatter excluded by a profile', () => {
    const tree = parse('---\ntitle: Secret\n---\n\nHello\n')
    const result = toMarkdown(tree, { profile: 'minimal' })
    expect(result.output).toBe('Hello\n')
    expect(result.diagnostics.map((entry) => entry.code)).toContain('profile-construct-degraded')
  })

  it('does not retain a note referenced only inside a text-only denied link', () => {
    const source = '[bad [^n]](javascript:foo)\n\n[^n]: note\n'
    const tree = parse(source)
    expect(render(source, { profile: 'comment' })).not.toContain('note')
    for (const write of [toMarkdown, toPlainText, toAnsi]) {
      expect(write(tree, { profile: 'comment' }).output).not.toContain('note')
    }
  })

  it('does not write excluded definitions kept for resolution', () => {
    for (const source of ['[id]: https://example.com\n\nHello.\n', '*[A]: expansion\n\nHello.\n']) {
      const tree = parse(source)
      for (const write of [toMarkdown, toPlainText, toAnsi]) {
        expect(write(tree, { profile: 'minimal' }).output).toBe('Hello.\n')
      }
    }
  })

  it('keeps degraded image text inside a denied link label', () => {
    const source = '[bad ![alt](x.png)](javascript:foo)\n'
    const tree = parse(source)
    expect(render(source, { profile: 'comment' })).toBe('<p>bad [img: alt]</p>')
    expect(toMarkdown(tree, { profile: 'comment' }).output).toBe('bad [img: alt\\]\n')
    for (const write of [toPlainText, toAnsi]) {
      expect(write(tree, { profile: 'comment' }).output).toBe('bad [img: alt]\n')
    }
  })
})
