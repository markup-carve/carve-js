// carve#8837: a cell writes a soft break as a space (C2-W-067), and `%%` behind a space opens a line comment (C2-B-133).
// The opener takes one backslash (C2-W-088), also where the space stands in another node.
import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'

type Json = { type: string, [key: string]: unknown }

const text = (value: string): Json => ({ type: 'text', value })
const soft: Json = { type: 'soft_break' }
const node = (type: string, ...children: Json[]): Json => ({ type, children })
const braced: Json = { type: 'comment', form: 'braced', value: 'c' }

function cell(...children: Json[]): DocumentNode {
  return { type: 'document', astVersion: '3.0', children: [{
    type: 'table', columns: [{ type: 'table_column' }], children: [{ type: 'table_body', children: [{
      type: 'table_row', children: [{ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] }],
    }] }],
  }] } as unknown as DocumentNode
}

const AT = '/children/0/children/0/children/0/children/0/children/0/children'

describe('carve#8837: percent signs behind a lost break of a cell', () => {
  it('escapes the opener once and reports only the break', () => {
    const { source, diagnostics } = writeWithDiagnostics(cell(node('emphasis', soft, text('%% z')), text('a')))
    expect(source).toBe('| {/ \\%% z/}a |\n')
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([['structure-unspellable', `${AT}/0/children/0`]])
  })

  it.each([
    ['a text before the break', [node('strong', text('x'), soft, text('%%')), text('a')], '| {*x \\%%*}a |'],
    ['two openers', [node('emphasis', text('x'), soft, text('%% z'), soft, text('%% y')), text('a')], '| {/x \\%% z \\%% y/}a |'],
    ['small caps, which have no mark', [node('emphasis', node('small_caps', text('x'), soft), text('%% z'))], '| /x \\%% z/ |'],
    ['the opener in small caps', [node('emphasis', text('x'), soft, node('small_caps', text('%% z')))], '| /x \\%% z/ |'],
    ['the base of a ruby', [node('emphasis', text('x'), soft, { type: 'ruby', pairs: [
      { type: 'ruby_pair', base: [text('%% z')], annotation: [text('r')] }] })], '| /x \\%% z(r)/ |'],
    ['a braced comment, behind which the signs are text', [node('emphasis', text('x'), soft, braced, text('%% z'))], '| /x {% c %}%% z/ |'],
    ['a mark, behind which the signs are text', [text('x'), soft, node('emphasis', text('%% z'))], '| x /%% z/ |'],
    ['a no-break space', [node('inline_footnote', { type: 'non_breaking_space' }, text('%%')), soft, soft], '| ^[\\ \\%%]   |'],
    ['a hard break that no row can start behind', [node('inline_footnote', { type: 'hard_break' }, text('%%')), soft, soft], '| ^[\\ \\%%]   |'],
  ])('%s', (_, content, source) => {
    const written = writeWithDiagnostics(cell(...content)).source
    expect(written).toBe(`${source}\n`)
    expect(JSON.stringify(parse(written))).not.toContain('"form":"line"')
  })
})
