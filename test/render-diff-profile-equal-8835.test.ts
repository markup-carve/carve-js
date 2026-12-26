import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff, type RenderOptions } from '../public/index.ts'

const COMMENT: RenderOptions = { profile: 'comment' }
const ONE_TWO = '<del class="carve-diff">one</del><ins class="carve-diff">two</ins>'
const diff = (before: string, after: string, options?: RenderOptions): string =>
  renderDiff(parse(before), parse(after), options)

describe('renderDiff of text that the profile writes the same (carve#8835)', () => {
  it.each([
    ['a [x]{.p}', 'a [x]{.q}'],
    ['a [x]{.p} b', 'a x b'],
    ['[one *two*]{.x}', '[*one* two]{.x}'],
    ['[one two]{.x}', '[one]{.x} two'],
    ["[it's]{.x} so", "it's so"],
    ['a [n](javascript:x)', 'a [*n*](javascript:y)'],
    ['a [n](javascript:x) b', 'a n b'],
    ['[a [n](javascript:x) b][zz]', '[a n b][zz]'],
    ['[a [n](javascript:x) b](/u)', '[a n b](/u)'],
    ['a {# c #}b', 'a b'],
    ['a {% c %}b', 'a b'],
    ['a\n%% c\nb', 'a\nb'],
    ['*a [x]{.p}* b', '*a x* b'],
    ['- a [x]{.p}', '- a [x]{.q}'],
    ['a [x[^n]]{.p}\n\n[^n]: N', 'a x[^n]\n\n[^n]: N'],
    ['a [^n]\n\n[^n]: N', 'a \\[^n]\n\n[^n]: N'],
  ])('writes no mark: %s', (before, after) => {
    const next = render(parse(after), COMMENT)
    expect(render(parse(before), COMMENT)).toBe(next)
    expect(diff(before, after, COMMENT)).toBe(next)
  })

  it('marks the change of the written text alone', () => {
    expect(diff('[a [x]{.p}]{.s} one', '[a [x]{.q}]{.s} two', COMMENT)).toBe(`<p>a x ${ONE_TWO}</p>`)
    expect(diff('a [x]{.p} b one', 'a x b two', COMMENT)).toBe(`<p>a x b ${ONE_TWO}</p>`)
    expect(diff('a [*n* one](javascript:x)', 'a [n two](javascript:y)', COMMENT)).toBe(`<p>a n ${ONE_TWO}</p>`)
    expect(diff('a `r`{=html} one', 'a r two', { profile: 'article' })).toBe(`<p>a r ${ONE_TWO}</p>`)
  })

  it('writes a reference to a degraded heading as the render does', () => {
    expect(diff('see [h][] one\n\n= h', 'see [h][] two\n\n= h', COMMENT)).toBe(`<p>see [h][] ${ONE_TWO}</p>\n<p># h</p>`)
  })

  it('leaves a definition that writes nothing as it is', () => {
    const definition = '{$u}: [t](javascript:x)'
    expect(diff(`one\n\n${definition}`, `two\n\n${definition}`, { ...COMMENT, roundtrip: true }))
      .toBe(`<p>${ONE_TWO}</p>\n<template data-carve-snippets>${definition}</template>`)
    const allowed: RenderOptions = { ...COMMENT, strictLosses: true, allowLosses: ['profile-construct-degraded'] }
    expect(diff('one\n\n[^n]: [t](javascript:x)', 'two\n\n[^n]: [t](javascript:x)', allowed)).toBe(`<p>${ONE_TWO}</p>`)
  })

  it('reads a lone image that the profile writes as text as a plain paragraph', () => {
    expect(diff('- ![i](i.png)', '- ![i](i.png)\n  ^ x', { profile: 'minimal' })).toBe(`<ul>
  <li>[img: i]
    <ins class="carve-diff">
      <p>x</p>
    </ins>
  </li>
</ul>`)
  })

  it('still marks the authored change without a profile', () => {
    expect(diff('a [x]{.p}', 'a [x]{.q}')).toBe('<p>a <del class="carve-diff"><span class="p">x</span></del>' +
      '<ins class="carve-diff"><span class="q">x</span></ins></p>')
  })

  it('leaves both trees as they were', () => {
    const [before, after] = [parse('a {# c #}[x *y*]{.p} [n](javascript:x)'), parse('b [x]{.p}\n%% c\nz')]
    const copies = [structuredClone(before), structuredClone(after)]
    renderDiff(before, after, COMMENT)
    expect([before, after]).toEqual(copies)
  })

  it('still refuses a loss of the old tree under strictLosses', () => {
    for (const lost of ['[x]{.p} y', 'y [n](javascript:x)']) {
      expect(() => diff(lost, 'z', { ...COMMENT, strictLosses: true }), lost).toThrow()
    }
    const allowed: RenderOptions = { ...COMMENT, strictLosses: true, allowLosses: ['profile-construct-degraded'] }
    expect(diff('[one]{.p}', 'two', allowed)).toBe(`<p>${ONE_TWO}</p>`)
  })
})
