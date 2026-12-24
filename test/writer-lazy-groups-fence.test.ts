// C2-W-033, C2-B-024: a div over groups of quotes whose lists take lazy lines keeps its closer where the lines read back only together.
import { expect, it } from 'vitest'
import { formatWithDiagnostics, parseWithLayout, render, writeWithDiagnostics } from '../src/index.ts'

const group = (quote: string, lazy: string): string => `${quote}- [\n${lazy}- ][]\n`

it.each([
  ['::::: foo\n', '> ', '', 2, '::: foo\n', ':::\n'],
  ['::::: foo\n', '> ', '', 3, '::: foo\n', ':::\n'],
  ['- ::: foo\n', '  > ', '  ', 2, '- ::: foo\n', '  :::\n'],
  ['> ::: foo\n', '> > ', '> ', 2, '> ::: foo\n', '> :::\n'],
])('closes the div of %j over groups of %j', (opener, quote, lazy, count, written, closer) => {
  const body = group(quote, lazy).repeat(count)
  const { source } = formatWithDiagnostics(opener + body)
  expect(source).toBe(written + body + closer)
  expect(formatWithDiagnostics(source)).toEqual({ source, diagnostics: [] })
  expect(render(source)).toBe(render(opener + body))
})

it('closes the div of a tree without inline positions', () => {
  const body = group('> ', '').repeat(2)
  const { tree, layout } = parseWithLayout(`::::: foo\n${body}`, { positions: false })
  expect(writeWithDiagnostics(tree, { layout })).toEqual({ source: `::: foo\n${body}:::\n`, diagnostics: [] })
})
