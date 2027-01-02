// carve#8788: A footnote adds nothing to the anchor of its heading, and headings in notes count after those of the body, by first use.
import { describe, expect, it } from 'vitest'
import { listTable } from '../extensions/blocks/list-table.ts'
import { parse } from '../src/api.ts'
import type { ParagraphNode } from '../src/ast.ts'
import { toMarkdown } from '../src/export/index.ts'

describe('the anchor of an exported heading with a footnote', () => {
  it.each([
    ['{#a}\n= Head[^n]\n\n{#b}\n= Other^[note]\n\n[a](#a) [b](#b)\n\n[^n]: note\n', '# Head[^n]\n\n# Other[^1]\n\n[a](#head) [b](#other)\n\n[^1]: note\n[^n]: note\n'],
    ['[^p]: {#a}\n  = H\n\n[^q]: {#b}\n  = H\n\n{#c}\n= H\n\nx[^q] y[^p] </#a> </#b> </#c>\n', '# H\n\nx[^q] y[^p] [H](#h-2) [H](#h-1) [H](#h)\n\n[^p]: # H\n[^q]: # H\n'],
    ['[^n]: {#a}\n  = First\n\n{#a}\n= Second\n\n[^n] </#a>\n', '# Second\n\n[^n] [First](#first)\n\n[^n]: # First\n'],
    ['= Head[^n]\n\n</#Head>\n', '# Head\\[^n\\]\n\n[Head](#head)\n'],
    ['x[^n]\n\n= Head *b^[note]*\n\n</#Head-b>\n\n[^n]: y\n', 'x[^n]\n\n# Head **b[^1]**\n\n[Head b](#head-b)\n\n[^1]: note\n[^n]: y\n'],
    ['[^n]: = H\n\n= H\n\n</#H> </#H-2>\n', '# H\n\n[H](#h) </#H-2>\n\n[^n]: # H\n'],
  ])('writes %j', (source, expected) => {
    expect(toMarkdown(parse(source)).output).toBe(expected)
  })
})

it('numbers a heading in the note of a list table caption behind those of its rows', () => {
  const source = '::: list-table "C[^a]"\n- - D[^b]\n:::\n\nx[^c]\n\n</#a> </#b> </#c>\n\n'
    + '[^b]: {#b}\n  = H\n\n[^a]: {#a}\n  = H\n\n[^c]: {#c}\n  = H\n'
  const includes = { file: 'main.crv', resolver: () => ({ id: 'q', text: 'q\n' }) }
  for (const extensions of [listTable().extensions, []]) {
    for (const include of ['', '{{ q }}\n\n']) {
      expect(toMarkdown(parse(include + source, { extensions, includes })).output).toContain('\n[H](#h-1) [H](#h) [H](#h-2)\n')
    }
  }
})

it('does not count the notes of a long description, which Markdown does not write', () => {
  for (const first of ['y[^a]\n', '::: list-table "C[^a]"\n- - D\n:::\n']) {
    const tree = parse(`![i](a.png)\n\n${first}\nx[^b]\n\n</#a> </#b>\n\n[^a]: {#a}\n  = H\n\n[^b]: {#b}\n  = H\n`)
    const [image] = (tree.children[0] as ParagraphNode).children
    if (image?.type !== 'image') throw new Error('no image')
    image.longDescription = [{ type: 'paragraph', children: [{ type: 'footnote_ref', key: 'b', namespace: 'footnote' }] }]
    expect(toMarkdown(tree).output).toContain('\n[H](#h) [H](#h-1)\n')
  }
})

it('numbers the headings of notes beside a list table with a very wide caption', () => {
  const tree = parse('::: list-table "C"\n- - D\n:::\n\nx[^a] </#a>\n\n[^a]: {#a}\n  = H\n')
  const [table] = tree.children
  if (table?.type !== 'div') throw new Error('no div')
  table.title = Array.from({ length: 150_000 }, () => ({ type: 'text', value: 'x' }))
  expect(toMarkdown(tree).output).toContain('[H](#h)')
})
