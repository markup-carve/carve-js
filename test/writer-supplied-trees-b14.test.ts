import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children?: unknown[], more: Fields = {}): Fields =>
  ({ type, ...children === undefined ? {} : { children }, ...more })
const text = (value: string): Fields => node('text', undefined, { value })
const paragraph = (...children: unknown[]): Fields => node('paragraph', children)

/** The source of a document of `children`, and what each report names. */
function written(...children: unknown[]): [source: string, losses: string[]] {
  const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)]
}

describe('a supplied tree with a loss', () => {
  it('C2-W-117: escapes a text that spells an extension behind a lost one of its name', () => {
    const extension = node('inline_extension', [text('c')], { name: 'k' })
    expect(written(paragraph(text('a\n\nb '), text('u'), extension, text(':k[a] b')))).toEqual(
      ['a\n\nb u:k[c]\\:k[a] b\n', ['field /children/0/children/0/value', 'structure /children/0/children/2']])
  })

  it('C2-W-117: escapes a text that spells a code span around another backtick run', () => {
    const link = node('link', [text('c')], { href: '#' })
    expect(written(paragraph(text('a\n\nb '), link, text('/a/'), text('`a``!`{.x}')))).toEqual(
      ['a\n\nb [c](#)\\/a/\\`a``!`\\{.x}\n', ['field /children/0/children/0/value']])
  })

  it('C2-W-117: escapes the backticks of two texts that take in the opener of a mark between them', () => {
    const term = node('definition_term', [text('`c`é 1. '), node('strong', [text('%% note{% x'), text('y %} `c`')])])
    const list = node('definition_list', [term, node('definition_description', [paragraph(text('a\n\nb '))])])
    expect(written(list)).toEqual([
      ':: \\`c\\`é 1. *%% note\\{% xy %} \\`c`*\n: a\n\n  b\n', ['field /children/0/children/1/children/0/children/0/value']])
  })
})
