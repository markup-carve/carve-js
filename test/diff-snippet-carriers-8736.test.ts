// carve#8736: a diff with `roundtrip` keeps the carriers of a snippet use (C2-H-215, C2-H-222), and their numbers alone
// change nothing (C2-H-219).
import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff } from '../public/index.ts'

const diff = (before: string, after: string): string => renderDiff(parse(before), parse(after), { roundtrip: true })

describe('snippet carriers in a diff', () => {
  it('keeps the carrier of an unchanged use in a changed paragraph', () => {
    expect(diff('{$v}: [k](/w)\n\na {{ $v }}\n', '{$v}: [k](/w)\n\nn a {{ $v }}\n')).toBe(
      '<template data-carve-snippets>{$v}: [k](/w)</template>\n' +
      '<p><ins class="carve-diff">n </ins>a <a href="/w" data-carve-snippet="1:inline:$v">k</a></p>')
  })

  it('keeps the carrier in the text of a changed link', () => {
    expect(diff('{$v}: [k](/w)\n\n[b a {{ $v }}](/x)\n', '{$v}: [k](/w)\n\n[a {{ $v }}](/x)\n'))
      .toContain('a <span data-carve-snippet="1:inline:$v">k</span></a>')
  })

  it('leaves a note unmarked when only the number of its use changed', () => {
    const after = '{$v}: k\n\nn {{ $v }} a[^1]\n\n[^1]: {{ $v }}\n'
    const html = diff('{$v}: k\n\na[^1]\n\n[^1]: {{ $v }}\n', after)
    const section = (text: string): string => text.slice(text.indexOf('<section'))
    expect(section(html)).toBe(section(render(after, { roundtrip: true })))
    expect(html).toContain('<p data-carve-snippet="2:block:$v">k')
    expect(html).not.toMatch(/<(?:del|ins) class="carve-diff">\n {2}<section/)
  })
})
