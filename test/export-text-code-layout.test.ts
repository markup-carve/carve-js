// The blank lines and the indentation of code in the plain-text and ANSI exports.
import { expect, it } from 'vitest'
import { toAnsi, toPlainText } from '../src/export/index.ts'
import { parse } from '../src/index.ts'

const plain = (source: string): string => toPlainText(parse(source)).output

it.each([
  ['```txt\nA\n\n\nB\n```', 'A\n\n\nB\n'],
  ['a\n\n```\n\n\n  A\n\n\n```\n\n\nb', 'a\n\n\n\n  A\n\n\n\nb\n'],
  ['- ```\n  A\n\n\n  B\n  ```', '- A\n\n\nB\n'],
  ['> ```\n> A\n>\n>\n> B\n> ```', '"A\n\n\nB"\n'],
  ['x[^n]\n\n[^n]: ```\n  A\n\n\n  B\n  ```', 'x[n]\n\n[^n]: A\n\n\nB\n'],
])('keeps the blank lines of code in %j', (source, written) => {
  expect(plain(source)).toBe(written)
})

it('writes a code block of a table cell on one line', () => {
  const tree = parse('| x |')
  const table = tree.children[0]!
  if (table.type !== 'table') throw new Error(table.type)
  const [section] = table.children
  if (section === undefined || section.type === 'comment') throw new Error('no section')
  const [row] = section.children
  if (row === undefined || row.type === 'comment') throw new Error('no row')
  row.children[0]!.children = [{ type: 'code_block', value: 'A\n\n\nB\n' }]
  expect(toPlainText(tree).output).toBe('A B\n')
})

it.each([
  '```\n  a\n  b\n```',
  '- ```\n    a\n    b\n  ```\n- c',
  'x[^n]\n\n[^n]: ```\n    a\n    b\n  ```',
  '```\na\n\n\n```',
  '|= H |= I |\n| *a* | `b` |\n\n> q\n\n= T\n',
])('writes the same ANSI layout without colors: %j', (source) => {
  const tree = parse(source)
  expect(toAnsi(tree, { useColors: false }).output).toBe(toAnsi(tree).output.replace(/\x1b\[[0-9;]*m/gu, ''))
})

it('keeps the indentation of the first code line without colors', () => {
  expect(toAnsi(parse('```\n  a\n  b\n```'), { useColors: false }).output).toBe('    a\n    b\n')
})
