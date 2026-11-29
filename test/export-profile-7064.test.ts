// Ports carve-rs 0.1.14 tests/profiles.rs::applies_to_non_html_renderers_too.
import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

describe('export profiles (carve#7064)', () => {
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
