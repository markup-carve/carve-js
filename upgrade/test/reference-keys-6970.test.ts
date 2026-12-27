import { describe, expect, it } from 'vitest'
import { compareHtmlExact } from '../src/compare.ts'
import { html01, html02 } from '../src/engines.ts'
import { upgrade } from '../src/upgrade.ts'

describe('carve-js#6970: a collapsed reference whose text changes keeps its key', () => {
  it.each([
    ['_u v_', '{_u v_}'],
    ['~s t~', '{~s t~}'],
    ['=h i=', '{=h i=}'],
    ['/*z*/', '*/z/*'],
    ['{--}', '--'],
    ['*_n_*', '*{_n_}*'],
    ['a _u_ ~s~', 'a {_u_} {~s~}'],
  ])('%s', (key, text) => {
    const result = upgrade(`[${key}][]\n\n[${key}]: /url\n`)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(`[${text}][${key}]\n\n[${key}]: /url\n`)
  })

  it.each([
    ['a pipe in a table cell', '| [x \\| _u_][] | y |\n\n[x | _u_]: /url\n', '[x \\| {_u_}][x \\| _u_]'],
    ['a pipe behind the underline', '| [_u_ \\| x][]{.a} |\n\n[_u_ | x]: /url\n', '[{_u_} \\| x][_u_ \\| x]{.a}'],
    ['a leading at-sign', '[@bob _u_][]\n\n[ @bob _u_]: /url\n', '[@bob {_u_}][ @bob _u_]'],
    ['a comment mark in code', '[_u_ `a %% x`][]\n\n[_u_ `a %% x`]: /url "t"\n', '[{_u_} `a %% x`](/url "t")'],
    ['a comment mark beside attributes', '[_u_ `a %% x`][]{.a}\n\n[_u_ `a %% x`]: /url\n', '[{_u_} `a %% x`](/url){.a}'],
    ['a pipe in a table caption', '| a |\n^ cap [_u_ | x][]\n\n[_u_ | x]: /url\n', '[{_u_} | x][_u_ | x]'],
    ['a comment mark at the start', '[%% _u_][]\n\n[%% _u_]: /url {.c}\n', '[{% _u_%}][%% _u_]'],
    ['a full reference as it stands', '| [_u_ \\| x][y]{title="][]"} |\n\n[y]: /url\n', '[{_u_} \\| x][y]{title="][]"}'],
  ])('writes %s', (_name, input, link) => {
    const result = upgrade(input)
    expect(result.check).toBe('pass')
    expect(result.output).toContain(link)
  })

  it('in a footnote that nothing references', () => {
    const input = '_q_\n\n[^n]: *x* [_u v_][]\n\n[_u v_]: /url\n'
    const result = upgrade(input)
    const reference = '\nz[^n]\n'
    expect(result.check).toBe('pass')
    expect(compareHtmlExact(html01(input + reference), html02(result.output + reference, false)).equal).toBe(true)
  })

  it.each([
    ['text that stays', '[/a b/][]\n\n[/a b/]: /url\n', '[/a b/][]\n\n[/a b/]: /url\n'],
    ['a label of its own', '[_u v_][x]\n\n[x]: /url\n', '[{_u v_}][x]\n\n[x]: /url\n'],
    ['an image', '![_u v_][]\n\n[_u v_]: /url\n', '![_u v_][]\n\n[_u v_]: /url\n'],
    ['no definition', '[_u v_][]\n', '[\\_u v\\_][]\n'],
  ])('adds no label to a reference with %s', (_name, input, output) => {
    const result = upgrade(input)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
  })
})
