// carve#8744: a hard-break div with a soft break takes the class form (C2-L-034, C2-W-081). CC-9012, CC-9013.
import { describe, expect, it } from 'vitest'
import { type DocumentNode, formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'

type Item = Record<string, unknown>
const text = (value: string): Item => ({ type: 'text', value })
const soft = { type: 'soft_break' }
const hard = { type: 'hard_break' }
const comment = { type: 'comment', form: 'line', value: 'c' }
const paragraph = (...children: Item[]): Item => ({ type: 'paragraph', children })
const div = (classes: string[], ...children: Item[]): Item => ({ type: 'div', attrs: { classes }, children })

function written(block: Item): [string, string[]] {
  const output = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block] } as unknown as DocumentNode)
  return [output.source, output.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

const AT = 'structure-unspellable /children/0/children/0'

describe('carve#8744: a hard-break div with a soft break', () => {
  it.each<[string, Item, string, string]>([
    ['the class alone', div(['hardbreaks'], paragraph(text('a'), soft, text('b'))), '::: hardbreaks\na\nb\n:::\n', `${AT}/children/1`],
    ['a kind class and a hard break', div(['note', 'hardbreaks'], paragraph(text('a'), hard, text('b'), soft, text('c'))),
      '{.note .hardbreaks}\n:::\na\\\nb\nc\n:::\n', `${AT}/children/3`],
    ['the break in an emphasis', div(['hardbreaks'], paragraph({ type: 'emphasis', children: [text('a'), soft, text('b')] })),
      '::: hardbreaks\n/a\nb/\n:::\n', `${AT}/children/0/children/1`],
    ['the break in a quote', div(['hardbreaks'], { type: 'block_quote', children: [paragraph(text('a'), soft, text('b'))] }),
      '::: hardbreaks\n> a\n> b\n:::\n', `${AT}/children/0/children/1`],
    ['the break in an inner hard-break div', div(['hardbreaks'], div(['hardbreaks'], paragraph(text('a'), soft, text('b'))), paragraph(text('c'), hard, text('d'))),
      ':::: hardbreaks\n::: hardbreaks\na\nb\n:::\n\nc\\\nd\n::::\n', `${AT}/children/0/children/1`],
    ['a hard break behind a line comment', div(['hardbreaks'], paragraph(text('a'), comment, hard, text('b'), soft, text('c'))),
      '::: hardbreaks\na %% c\nb\nc\n:::\n', `${AT}/children/4`],
    ['a hard break behind a line comment at the end of a link',
      div(['hardbreaks'], paragraph({ type: 'link', href: 'b', children: [text('a'), comment, hard] }, text(' b'), soft, text('c'))),
      '::: hardbreaks\n[a %% c\n](b) b\nc\n:::\n', `${AT}/children/2`],
  ])('C2-L-034: writes the class form for %s', (_name, block, source, loss) => {
    expect(written(block)).toEqual([source, [loss]])
  })

  it('C2-L-034: keeps the opener where every line break is a hard break', () => {
    expect(written(div(['hardbreaks'], paragraph(text('a'), hard, text('b'))))).toEqual(['::: \\\na\nb\n:::\n', []])
  })

  it('C2-A-068: keeps an authored class form with a line comment before a line end', () => {
    const source = '{.hardbreaks}\n::: box\na %% c\nb\n:::\n'
    expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
    expect(parse(formatWithDiagnostics(source).source)).toEqual(parse(source))
  })
})
