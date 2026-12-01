import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7260: GFM import restores 0.1 roundtrip definition-list carriers', () => {
  it('rebuilds a nested definition list', () => {
    const input = '<!-- carve: :: Outer -->\n**Outer**\n\n<!-- carve: : -->\nbody\n\n<!-- carve:2 :: Inner -->\n**Inner**\n\n'
      + '<!-- carve:2 : -->\ninner body\n\n<!-- carve:2 -->\n\n<!-- carve: -->\n'
    const source = ':: Outer\n: body\n\n  :: Inner\n  : inner body\n'
    expect(fromGfm(input)).toBe(source)
    expect(render(source)).toBe('<dl>\n  <dt>Outer</dt>\n  <dd>\n    <p>body</p>\n    <dl>\n      <dt>Inner</dt>\n'
      + '      <dd>inner body</dd>\n    </dl>\n  </dd>\n</dl>')
  })

  it('keeps several terms and descriptions, multi-block descriptions, and term content', () => {
    const input = '<!-- carve: :: A -->\n**A *x***\n\n<!-- carve: :: B -->\n**B**\n\n<!-- carve: : -->\none\n\ntwo\n\n'
      + '<!-- carve: : -->\nthree\n\n<!-- carve: -->\n'
    expect(fromGfm(input)).toBe(':: A /x/\n:: B\n: one\n\n  two\n: three\n')
  })

  it('rebuilds a list inside a list item and a block quote', () => {
    expect(fromGfm('- item\n\n  <!-- carve: :: T -->\n  **T**\n\n  <!-- carve: : -->\n  d\n\n  <!-- carve: -->\n'))
      .toBe('- item\n\n  :: T\n  : d\n')
    expect(fromGfm('> <!-- carve: :: Q -->\n> **Q**\n>\n> <!-- carve: : -->\n> q\n>\n> <!-- carve: -->\n'))
      .toBe('> :: Q\n> : q\n')
  })

  it('attaches attribute preludes, a nested one included', () => {
    expect(fromGfm('<!-- carve: {#d .c} -->\n<!-- carve: :: T -->\n**T**\n\n<!-- carve: : -->\nd\n\n<!-- carve: -->\n'))
      .toBe('{#d .c}\n:: T\n: d\n')
    const nested = '<!-- carve: :: T -->\n**T**\n\n<!-- carve: : -->\nd\n\n<!-- carve: {#n} -->\n<!-- carve:2 :: U -->\n**U**\n\n'
      + '<!-- carve:2 : -->\ne\n\n<!-- carve:2 -->\n\n<!-- carve: -->\n'
    expect(fromGfm(nested)).toBe(':: T\n: d\n\n  {#n}\n  :: U\n  : e\n')
  })

  it('pairs with admonition carriers in either order', () => {
    expect(fromGfm('<!-- carve: :: T -->\n**T**\n\n<!-- carve: : -->\nd\n\n<!-- carve: ::: note -->\nn\n\n'
      + '<!-- carve: ::: -->\n\n<!-- carve: -->\n')).toBe(':: T\n: d\n\n  ::: note\n  n\n  :::\n')
    expect(fromGfm('<!-- carve: :::: tip -->\n<!-- carve: :: T -->\n**T**\n\n<!-- carve: : -->\nd\n\n<!-- carve: -->\n\n'
      + '<!-- carve: :::: -->\n')).toBe('::: tip\n:: T\n: d\n:::\n')
  })

  it('leaves an unbalanced set or a term without its bold fallback as comments', () => {
    expect(fromGfm('<!-- carve: :: T -->\n**T**\n\n<!-- carve: : -->\nd\n')).toBe('%% carve: :: T\n\n*T*\n\n%% carve: :\n\nd\n')
    expect(fromGfm('<!-- carve:2 :: T -->\n**T**\n\n<!-- carve:2 : -->\nd\n\n<!-- carve:2 -->\n'))
      .toBe('%% carve:2 :: T\n\n*T*\n\n%% carve:2 :\n\nd\n\n%% carve:2\n')
    expect(fromGfm('<!-- carve: :: T -->\nplain\n\n<!-- carve: : -->\nd\n\n<!-- carve: -->\n'))
      .toBe('%% carve: :: T\n\nplain\n\n%% carve: :\n\nd\n\n%% carve:\n')
    expect(fromGfm('<!-- carve: :: T -->\n**T**\n\nKEEP\n\n<!-- carve: : -->\nd\n\n<!-- carve: -->\n'))
      .toBe('%% carve: :: T\n\n*T*\n\nKEEP\n\n%% carve: :\n\nd\n\n%% carve:\n')
  })
})
