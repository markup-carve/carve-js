// A mark around a ruby without pairs writes nothing, so it is left out, and both are reported (C2-W-116, C2-W-124).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../public/index.ts'

const RUBY: Inline = { type: 'ruby', pairs: [] }
const text = (value: string): Inline => ({ type: 'text', value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const item = (...children: Block[]) => ({ type: 'list_item' as const, children })

function written(...children: Block[]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children } as DocumentNode)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('a mark around a ruby without pairs', () => {
  it.each<[string, Inline, string[]]>([
    ['the ruby', strong(RUBY), ['/children/0']],
    ['two rubies', strong(RUBY, RUBY), ['/children/0', '/children/1']],
    ['the ruby in another mark', strong({ type: 'emphasis', children: [RUBY] }), ['/children/0/children/0']],
    ['the ruby in small caps and an empty text', strong({ type: 'small_caps', children: [RUBY] }, text('')),
      ['/children/0/children/0']],
  ])('is left out around %s', (_, mark, rubies) => {
    expect(written(paragraph(text('a'), mark, text('b')))).toEqual(['ab\n',
      ['', ...rubies].map((place) => `structure-unspellable /children/0/children/1${place}`)])
  })

  it('is written where it holds something else', () => {
    expect(written(paragraph(strong(RUBY, text('x'))))).toEqual(['*x*\n',
      ['structure-unspellable /children/0/children/0/children/0']])
  })

  it('leaves an item with an empty body (C2-W-057)', () => {
    expect(written({ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [item(paragraph(strong(RUBY))), item(paragraph(text('z')))] } as Block)).toEqual(['- %%\n- z\n',
      ['structure-unspellable /children/0/children/0', 'structure-unspellable /children/0/children/0/children/0/children/0']])
  })
})
