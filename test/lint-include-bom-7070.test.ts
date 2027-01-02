import { expect, it } from 'vitest'
import { type IncludeAnswer, type IncludeNode, lint, parse, parseWithDiagnostics, render } from '../public/index.ts'

const encoder = new TextEncoder()

it.each([
  ['a whole file', '{{ s.crv }}\n', '\uFEFF[x](#nope)\n', 3],
  ['a file without the mark', '{{ s.crv }}\n', '[x](#nope)\n', 0],
  ['selected lines', '{{ s.crv @lines:3-3 }}\n', '\uFEFFa\n\n[x](#nope)\n', 6],
  ['a second mark, which is content', '{{ s.crv }}\n', '\uFEFF\uFEFF[x](#nope)\n', 6],
])('carve-js#7070, C2-B-165: a range counts the mark of an included file given as text or bytes: %s', (_name, page, text, offset) => {
  for (const answer of [text, encoder.encode(text)]) {
    const includes = { file: 'p.crv', resolver: (): IncludeAnswer => ({ id: 's.crv', text: answer }) }
    const found = lint(page, { includes }).filter(({ code }) => code === 'broken-fragment-link')
    expect(found.map(({ file, range }) => [file, range?.startOffset])).toEqual([['s.crv', offset]])
  }
})

it('carve-js#7070: lint and parseWithDiagnostics place a finding of the included bytes alike', () => {
  const resolver = (): IncludeAnswer => ({ id: 's.crv', text: encoder.encode('\uFEFF[a]: /u\n\n[a]: /v\n') })
  const includes = { file: 'p.crv', resolver }
  const places = (entries: ReturnType<typeof lint>): unknown => entries
    .filter(({ code }) => code === 'duplicate-link-reference-definition').map(({ file, range }) => ({ file, range }))
  const found = places(lint('{{ s.crv }}\n', { includes }))
  expect(found).toHaveLength(1)
  expect(found).toEqual(places(parseWithDiagnostics('{{ s.crv }}\n', { includes }).diagnostics))
})

it.each([
  ['a selected line', '{{ s.crv @lines:2-2 }}\n', 'x\n\uFEFF= Title\n', 2, 2],
  ['a second mark at the start of the file', '{{ s.crv }}\n', '\uFEFF\uFEFF= Title\n', 1, 3],
])('C2-B-165, C2-N-034: a U+FEFF that is not at the start of the file is content: %s', (_name, page, text, line, offset) => {
  const includes = { file: 'p.crv', resolver: (): IncludeAnswer => ({ id: 's.crv', text }) }
  expect(render(page, { includes })).toBe('<p>\uFEFF= Title</p>')
  const [include] = parse(page, { includes, positions: true }).children
  expect((include as IncludeNode).children?.[0]?.pos).toMatchObject({ startLine: line, startColumn: 1, startOffset: offset, endColumn: 9 })
})
