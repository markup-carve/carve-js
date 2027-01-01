// C2-H-205: the losses of a render stand in the order in which it reaches their constructs, the outer one first.
import { expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { parse, render, renderWithDiagnostics } from '../public/index.ts'
import { imgFence } from '../public/extensions.ts'
import { toMarkdown } from '../public/export.ts'

const paths = (source: string): (string | undefined)[] => renderWithDiagnostics(parse(source)).diagnostics.map(({ path }) => path)

it.each([
  ['a link', '[[a]{data-marker=x}](/u){data-marker=x}\n', '/children/0/children/0', '/children/0'],
  ['a quote', '{data-marker=x}\n> [a]{data-marker=x}\n', '/children/0', '/children/0/children/0'],
  ['a table row', '|{data-marker=x} a | b |{data-marker=x}\n', '/children/0/children/0/children/0', '/children/0'],
  ['a paragraph', '{data-marker=x}\n[a]{data-marker=x}\n', '/children/0', '/children/0'],
  ['a list item paragraph', '- {data-marker=x}\n  [a]{data-marker=x}\n', '/children/0/children/0/children/0', '/children/0'],
])('C2-H-205: reports %s before its content', (_, source, outer, inner) => {
  expect(paths(source)).toEqual([outer, outer + inner])
})

it('C2-H-205: maxLosses keeps the attribute of a paragraph before a link in it', () => {
  const source = '{$v}: [b](javascript:b)\n\n{data-marker=y}\n[a](javascript:a) {{ $v }}\n'
  const { diagnostics } = renderWithDiagnostics(parse(source), { maxLosses: 2 })
  expect(diagnostics.map(({ code }) => code)).toEqual(['carrier-attribute-dropped', 'destination-denied'])
})

it('C2-A-089, C2-B-213: a column the table does not declare takes no vertical mark from the head', () => {
  const cell = (value: string, more = {}): object =>
    ({ type: 'table_cell', header: false, ...more, children: [{ type: 'cell_paragraph', children: [{ type: 'text', value }] }] })
  const row = (...children: object[]): object => ({ type: 'table_row', children })
  const tree = { type: 'document', astVersion: '3.0', children: [{ type: 'table', columns: [{ type: 'table_column' }], children: [
    { type: 'table_head', children: [row(cell('a', { header: true }), cell('b', { header: true, align: 'left', valign: 'top' }))] },
    { type: 'table_body', children: [row(cell('1'), cell('2'))] },
  ] }] } as unknown as DocumentNode
  expect(render(tree)).toContain('<tr><td>1</td><td>2</td></tr>')
})

it('C2-H-016: the image of an image fence carries its source line last', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  const { extensions, renderers } = imgFence({ allowInline: true })
  const options = { extensions, renderers, sourceLines: true }
  const html = (source: string): string => render(parse(source, { extensions, positions: true }), options)
  expect(html(`x\n\n\`\`\`img\n${svg}\n\`\`\`\n`)).toMatch(/<img src="[^"]*" alt="" data-source-line="3">/)
  expect(html(`{title=t}\n\`\`\`img\n${svg}\n\`\`\`\n`)).toMatch(/<img [^>]*title="t" data-source-line="1">/)
  expect(html(`{inline}\n\`\`\`img\n${svg}\n\`\`\`\n`)).toMatch(/<svg [^>]*data-source-line="1"/)
})

it('C2-H-163: the Markdown export writes a link the comment profile refuses as its text', () => {
  const markdown = (source: string, options = {}): string => toMarkdown(parse(source), { profile: 'comment', ...options }).output
  expect(markdown('*a.*[/b/](javascript:1)\n')).toBe('<strong>a.</strong>b\n')
  expect(markdown('<javascript:2>\n')).toBe('javascript:2\n')
  expect(markdown('*a.*<javascript:_b_>\n')).toBe('<strong>a.</strong>javascript:\\_b\\_\n')
  expect(markdown('*a.*[b](/u)\n')).toBe('**a.**[b](/u)\n')
})
