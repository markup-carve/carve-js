// C2-N-098: which note keeps its label in the Markdown export, and the count of `note_N` (markup-carve/carve#8894).
import { expect, it } from 'vitest'
import { toMarkdown } from '../src/export/index.ts'
import { type DocumentNode, parse } from '../src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source), { strictLosses: true }).output

it.each([
  ['the note referenced first', 'x[^A] y[^a]\n\n[^a]: one\n\n[^A]: two', 'x[^A] y[^note_1]\n\n[^note_1]: one\n[^A]: two\n'],
  ['notes without a reference', '[^a]: x\n\n[^A]: y', '[^a]: x\n[^note_1]: y\n'],
  [
    'an unused note behind the used ones', 'x[^A]\n\n[^a]: one\n\n[^b c]: two\n\n[^A]: three\n\n[^d e]: four',
    'x[^A]\n\n[^note_1]: one\n[^note_2]: two\n[^A]: three\n[^note_3]: four\n',
  ],
  [
    'a reference inside a note', 'x[^p q]\n\n[^a]: one\n\n[^A]: two\n\n[^p q]: see[^A]',
    'x[^note_1]\n\n[^note_2]: one\n[^A]: two\n[^note_1]: see[^A]\n',
  ],
  ['labels that fold to two letters', 'x[^ss] y[^ß]\n\n[^ß]: one\n\n[^ss]: two', 'x[^ss] y[^note_1]\n\n[^note_1]: one\n[^ss]: two\n'],
])('counts in the order of first reference: %s', (_, source, written) => {
  expect(markdown(source)).toBe(written)
})

it('counts the length of a label in code points', () => {
  const tree = (key: string): DocumentNode =>
    JSON.parse(JSON.stringify(parse('A[^k]\n\n[^k]: Hi')).replaceAll('"key":"k"', `"key":"${key}"`)) as DocumentNode
  const longest = '😀'.repeat(999)
  expect(toMarkdown(tree(longest)).output).toBe(`A[^${longest}]\n\n[^${longest}]: Hi\n`)
  expect(toMarkdown(tree(`${longest}a`)).output).toBe('A[^note_1]\n\n[^note_1]: Hi\n')
})
