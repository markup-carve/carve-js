// C2-W-146 in a cell that a continuation row joins: its marks are asked for as in the same cell without that row.
import { expect, it } from 'vitest'
import { format, formatWithDiagnostics, lint, render } from '../src/index.ts'

const tags = (source: string): number => lint(source).filter(({ code }) => code === 'bare-html-tag').length

function check(source: string, expected: string, left = 0): void {
  const written = format(source)
  expect(written).toBe(expected)
  expect(format(written)).toBe(written)
  expect(render(written)).toBe(render(source))
  expect(tags(written)).toBe(left)
}

it('escapes a tag in a row that is kept as authored (carve-js#6733)', () => {
  check('*[A]: foo\n\n| A <i> |\n+ %% a |\n', '*[A]: foo\n\n| A \\<i> |\n+ %% a |\n')
  check('*[A]: foo\n\nx\n\n| A <i> <b> | *q |\n+ %% a | =y= |\n', '*[A]: foo\n\nx\n\n| A \\<i> \\<b> | *q |\n+ %% a | \\=y= |\n')
})

it('leaves code in such a row alone', () => {
  check('*[A]: foo\n\n| A `<i>` |\n+ %% a |\n', '*[A]: foo\n\n| A `<i>` |\n+ %% a |\n')
})

it('reads an escaped quote behind a brace as text (carve-js#6735)', () => {
  check("| a |\n+ {\\' \\<i> |\n", "| a |\n+ {\\' \\<i> |\n")
})

it.each([
  ['_a {_=<a>_}', '_a {_=<a>_}'],
  ['=x=<a>.=<b>.=y=', '\\=x=\\<a>.\\=\\<b>.\\=y='],
])('checks each round of %j as in a cell without a continuation (carve-js#6736)', (cell, expected) => {
  const left = tags(`| ${expected} |\n`)
  check(`| ${cell} |\n`, `| ${expected} |\n`, left)
  check(`| ${cell} |\n+ more |\n`, `| ${expected} |\n+ more |\n`, left)
  check(`| more |\n+ ${cell} |\n`, `| more |\n+ ${expected} |\n`, left)
})

it('asks for no pair across the pieces of a joined text', () => {
  check('| **a |\n+ b** |\n', '| **a |\n+ b** |\n')
  check('| _a |\n+ b_ |\n', '| _a |\n+ b_ |\n')
})

it('escapes a tag in a joined cell beside a loss in the caption (carve-js#6738)', () => {
  const { source: written } = formatWithDiagnostics('|z|\n+x|\n|<i>|\n+a|\n|z x|\n^ cap\\ \r')
  expect(written).toContain('| \\<i> |\n+ a |\n')
  expect(lint(written).map(({ code }) => code)).not.toContain('bare-html-tag')
})

it('lets a mark in a quoted attribute value take the closer behind it', () => {
  check('| {k="_a"} _b_ |\n+ more |\n| _y_ |\n', '| {k="_a"} _b_ |\n+ more |\n| \\_y_ |\n')
})
