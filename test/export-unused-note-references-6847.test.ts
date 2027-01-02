import { expect, it } from 'vitest'
import { toMarkdown, toPlainText } from '../src/export/index.ts'
import { parse } from '../src/index.ts'

const exported = (source: string, files: Record<string, string>): string[] => {
  const options = { includes: { file: 'main.crv', resolver: ({ path }: { path: string }) => ({ id: path, text: files[path] ?? '' }) } }
  return [toMarkdown(parse(source, options)).output, toPlainText(parse(source, options)).output]
}

it('C2-N-092: a link of a snippet in an unused note resolves in the file of the snippet definition', () => {
  const files = { 'c.crv': '{$t}: [l][r]\n\n[r]: /c\n' }
  expect(exported('{{ c.crv }}\n\nx\n\n[^n]: note {{ $t }}\n', files)).toEqual(
    ['x\n\n[^n]: note [l](/c)\n', 'x\n\n[^n]: note l\n'])
  // The link of the note itself still reads the definitions of its own file.
  expect(exported('{{ c.crv }}\n\n[r]: /m\n\n[^n]: {{ $t }} [m][r]\n', files)[0]).toBe('[^n]: [l](/c) [m](/m)\n')
})

it('C2-A-109: a reference in an unused note of a file that a quote includes resolves', () => {
  const files = { t: 'x [s][ref]\n\n[^a]: n [u][ref]\n\n[ref]: /x\n' }
  expect(exported('> {{ t }}\n', files)).toEqual(['> x [s](/x)\n\n[^a]: n [u](/x)\n', '"x s"\n\n[^a]: n u\n'])
})

it('C2-N-054: a link in a file that an unused note includes resolves in that file first', () => {
  const files = { a: '[r]: /outer\n\n[^n]: {{ b }}\n', b: '[link][r] [z][z]\n\n[r]: /inner\n', c: '{{ b }}\n\n[z]: /z\n' }
  expect(exported('> {{ a }}\n', files)[0]).toBe('> [r]: /outer\n\n[^n]: [link](/inner) [z\\][z\\]\n')
  expect(exported('[r]: /outer\n\n[^n]: {{ b }}\n', files)[0]).toBe('[r]: /outer\n\n[^n]: [link](/inner) [z\\][z\\]\n')
  // The scope ends with the include, and a file further out gives what the inner one lacks.
  expect(exported('[r]: /outer\n\n[^n]: {{ c }}\n\n    [m][r]\n', files)[0]).toBe('[^n]: [link](/inner) [z](/z)\n\n    [m](/outer)\n')
})

it('C2-N-054: a definition whose key only an included file uses, for its own definition, keeps its line', () => {
  const files = { one: '[x][r]\n\n[r]: /one\n', two: '[y][s]\n', def: '{$s}: [c][k]\n\n[k]: /def\n' }
  expect(exported('[r]: /top\n\n{{ one }}\n', files)).toEqual(['[r]: /top\n\n[x](/one)\n', '[r]: /top\n\nx\n'])
  // A file that lacks the key reads the definition of the file around it.
  expect(exported('[s]: /top\n\n{{ two }}\n', files)).toEqual(['[y](/top)\n', 'y\n'])
  // A snippet reads the file of its definition, which stands behind the use here.
  expect(exported('[k]: /top\n\n{{ $s }}\n\n{{ def }}\n', files)).toEqual(['[k]: /top\n\n[c](/def)\n', '[k]: /top\n\nc\n'])
})

it('a reference in an extension slot that no export writes uses no definition', () => {
  const includes = { file: 'main.crv', resolver: () => ({ id: 'q', text: 'q\n' }) }
  const tree = parse('[r]: /outer\n\n{{ q }}\n', { includes })
  const text = { type: 'text', value: 'x' } as const
  tree.extensions = [{ name: 'x.y', version: '1', required: false, slots: ['extra'] }]
  tree.children.push({
    type: 'block_extension', name: 'x.y', version: '1', children: [], fallback: [{ type: 'paragraph', children: [text] }],
    slots: { extra: [{ type: 'paragraph', children: [{ type: 'link', href: '/outer', key: 'r', namespace: 'link', refForm: 'full', children: [text] }] }] },
  })
  for (const write of [toMarkdown, toPlainText]) expect(write(tree).output).toBe('[r]: /outer\n\nq\n\nx\n')
})

it('a reference in metadata, which no export writes, uses no definition', () => {
  const tree = parse('[r]: /outer\n\n{{ q }}\n\nx\n', { includes: { file: 'main.crv', resolver: () => ({ id: 'q', text: 'q\n' }) } })
  const text = { type: 'text', value: 't' } as const
  tree.children.at(-1)!.metadata = { title: [{ type: 'link', href: '/outer', key: 'r', namespace: 'link', refForm: 'full', children: [text] }] }
  for (const write of [toMarkdown, toPlainText]) expect(write(tree).output).toBe('[r]: /outer\n\nq\n\nx\n')
})
