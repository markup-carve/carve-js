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
