// carve#7479: `%%` after whitespace starts a comment inside a label too (C2-I-077), so its references stay inline.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const CASES: [name: string, input: string, source: string][] = [
  ['a shortcut and a full reference', '[a %% b] and [t][a %% b]\n\n[a %% b]: /o\n', '[a \\%% b](/o) and [t](/o)\n'],
  ['a collapsed reference with a title', '[a %% b][]\n\n[a %% b]: /o "T"\n', '[a \\%% b](/o "T")\n'],
  ['images', '![a %% b] and ![t][a %% b]\n\n[a %% b]: /o\n', '![a %% b](/o) and ![t](/o)\n'],
  ['a label that ends with the marker', '[t][a %%]\n\n[a %%]: /o\n', '[t](/o)\n'],
  ['a label wrapped before the marker', '[t][a\n%% b]\n\n[a %% b]: /o\n', '[t](/o)\n'],
  ['an escaped marker', '[t][a \\%% b]\n\n[a \\%% b]: /o\n', '[t](/o)\n'],
  ['a no-break space before the marker', '[t][a&nbsp;%% b]\n\n[a&nbsp;%% b]: /o\n', '[t](/o)\n'],
  ['a marker in code', '[t][a ` %% ` b]\n\n[a ` %% ` b]: /o\n', '[t](/o)\n'],
  ['an unused definition', 'x\n\n[a %% b]: /o\n', 'x\n'],
  ['a marker glued to text', '[a%% b] and [t][a%% b]\n\n[a%% b]: /o\n', '[a%% b] and [t][a%% b]\n\n[a%% b]: /o\n'],
  ['a marker at the start', '[%% b] and [t][%% b]\n\n[%% b]: /o\n', '[%% b] and [t][%% b]\n\n[%% b]: /o\n'],
]

describe('a GFM reference label that holds a Carve comment', () => {
  for (const from of ['gfm', 'markdown'] as const) {
    it.each(CASES)(`${from}: %s`, (_name, input, source) => {
      expect(importDocument(input, { from }).source).toBe(source)
    })
  }

  it.each([
    ['a reference in a note', 'a[^n]\n\n[^n]: see [t][a %% b]\n\n[a %% b]: /o\n', 'a[^n]\n\n[^n]: see [t](/o)\n'],
    ['references in a table', '| [a %% b] | [t][a %% b] |\n|---|---|\n\n[a %% b]: /o\n', '|= [a \\%% b](/o) |= [t](/o) |\n'],
  ])('gfm: %s', (_name, input, source) => {
    expect(importDocument(input, { from: 'gfm' }).source).toBe(source)
  })
})
