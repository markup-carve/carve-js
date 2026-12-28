// carve#8903: a comment in front of the rows of a table leaves the escapes of the caption as they are without it (C2-W-088).
import { describe, expect, it } from 'vitest'
import { type DocumentNode, writeWithDiagnostics } from '../src/index.ts'

interface Json { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const paragraph = (...children: Json[]): Json => ({ type: 'paragraph', children })
const comment: Json = { type: 'comment', form: 'line', value: 'c' }
const lost: Json = { type: 'link', href: 'a b', children: [text('p')] }
const stands: Json = { type: 'link', href: '/x', children: [text('p')] }

function table(lead: Json[], caption: Json[]): Json {
  const cell = { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [text('a')] }] }
  const body = { type: 'table_body', children: [{ type: 'table_row', children: [cell] }] }
  return { type: 'table', columns: [{ type: 'table_column' }], children: [...lead, body],
    caption: { type: 'caption', children: [paragraph(...caption)] } }
}

/** The source and the losses of `block` above a definition of `k`, which makes `[k][]` and `[k]` links. */
function written(block: Json): { source: string, losses: string[] } {
  const definition = { type: 'link_reference_definition', namespace: 'link', key: 'k', href: '/u' }
  const tree = { type: 'document', astVersion: '3.0', children: [block, definition] }
  const { source, diagnostics } = writeWithDiagnostics(tree as unknown as DocumentNode)
  return { source, losses: diagnostics.map(({ code, path }) => `${code} ${path}`) }
}

describe('carve#8903: a caption behind a comment in front of the rows', () => {
  it('escapes a text that spells a link, beside a link that is lost (CC-9434)', () => {
    expect(written(table([comment], [text('[k][] '), lost]))).toEqual({
      source: '%% c\n| a |\n^ \\[k][] [p](a b)\n\n[k]: /u\n',
      losses: ['structure-unspellable /children/0/children/0', 'structure-unspellable /children/0/caption/children/0/children/1']
    })
  })

  it.each([
    ['a shortcut reference', [text('[k] '), lost], '\\[k] [p](a b)'],
    ['the lost link first', [lost, text(' [k][]')], '[p](a b) \\[k][]'],
    ['two references', [text('[k][] [k][] '), lost], '\\[k][] \\[k][] [p](a b)'],
    ['a link that can be spelled', [text('[k][] '), stands], '\\[k]\\[] [p](/x)'],
    ['an inline link', [text('[z](y) '), lost], '\\[z](y) [p](a b)'],
    ['a strong', [text('*z* x '), lost], '\\*z* x [p](a b)']
  ])('writes the caption as it is without the comment: %s', (_, caption, line) => {
    const source = `| a |\n^ ${line}\n\n[k]: /u\n`
    expect(written(table([], caption)).source).toBe(source)
    expect(written(table([comment], caption)).source).toBe(`%% c\n${source}`)
    expect(written(table([comment, comment], caption)).source).toBe(`%% c\n%% c\n${source}`)
  })

  it.each([
    ['a quote', (block: Json): Json => ({ type: 'block_quote', children: [block] }), '> %% c\n> | a |\n> ^ \\[k][] [p](a b)\n'],
    ['a list item', (block: Json): Json => ({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', children: [paragraph(text('x')), block] }] }), '- x\n\n  %% c\n  | a |\n  ^ \\[k][] [p](a b)\n']
  ])('escapes the text in %s', (_, wrap, source) => {
    expect(written(wrap(table([comment], [text('[k][] '), lost]))).source).toBe(`${source}\n[k]: /u\n`)
  })
})
