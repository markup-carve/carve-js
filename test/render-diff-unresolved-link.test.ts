import { describe, expect, it } from 'vitest'
import { parse, renderDiff } from '../public/index.ts'

const diff = (before: string, after: string): string => renderDiff(parse(before), parse(after))

describe('renderDiff of a reference that resolves to nothing', () => {
  it('marks the text once', () => {
    expect(diff('[the *big* one][zz]', '[the *big* two][zz]')).toBe('<p><del class="carve-diff">[the <strong>big</strong> one][zz]</del>' +
      '<ins class="carve-diff">[the <strong>big</strong> two][zz]</ins></p>')
  })

  it('marks a change of plain text', () => {
    expect(diff('[the one][zz]', '[the two][zz]'))
      .toBe('<p><del class="carve-diff">[the one][zz]</del><ins class="carve-diff">[the two][zz]</ins></p>')
  })

  it('compares the text of a link that the profile refuses', () => {
    expect(renderDiff(parse('[a c](javascript:x)'), parse('[b c](javascript:x)'), { profile: 'comment' }))
      .toBe('<p><del class="carve-diff">a</del><ins class="carve-diff">b</ins> c</p>')
  })

  it('marks the whole reference that a snippet use copies, in a link too', () => {
    const tree = (word: string) => parse(`{$s}: [the ${word}][zz]\n\n[p {{ $s }} q](/o) and a {{ $s }} b\n`)
    const html = renderDiff(tree('one'), tree('two'), { roundtrip: true })
    const change = (use: number) => '<del class="carve-diff">[the one][zz]</del>' +
      `<ins class="carve-diff"><span data-carve-snippet="${use}:inline:$s">[the two][zz]</span></ins>`
    expect(html).toContain(`p ${change(1)} q</a> and a ${change(2)} b</p>`)
  })
})
