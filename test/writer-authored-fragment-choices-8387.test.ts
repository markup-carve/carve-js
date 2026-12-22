import { expect, it } from 'vitest'
import { format, parseWithLayout, writeWithDiagnostics } from '../public/index.ts'
import { ofType } from './support/nodes.ts'

it('rechecks the necessary subset of escapes against retained fragments', () => {
  const input = '| \\----> /a | \\*a* *a |\n+ b/ | x* |\n'
  expect(format(input, { normalize: true })).toBe(input)
  expect(format(input)).toBe(input)
})

it.each([true, false])('keeps explicit row and cell facts despite orphan layout records with positions %s', positions => {
  const source = '| a b |\n+ c \\----> |\n'
  const { tree, layout } = parseWithLayout(source, { positions })
  const orphan = (path: string) => path.replace('/children/0', '/children/42')
  const nodes = layout.nodes.filter(entry => !entry.sourceFormat)
  const good = nodes.length
  for (const entry of layout.nodes) {
    const wraps = entry.wraps?.map(wrap => ({ ...wrap, path: orphan(wrap.path), offset: 2 }))
    nodes.push({ ...entry, path: orphan(entry.path), ...(wraps && { wraps }) })
  }
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes } })).toMatchObject({ source, diagnostics: [] })
  expect(writeWithDiagnostics(tree, { layout: { ...layout, nodes: nodes.slice(good) } })).toMatchObject({
    source: '| a b c \\----> |\n', diagnostics: [],
  })
})

it.each([true, false])('tries lazy prefixes before replacing an edited paragraph with positions %s', positions => {
  const input = '[^a]: *a\n{*\n- (*\n\n  old\n'
  const { tree, layout } = parseWithLayout(input, { positions })
  const note = ofType(tree.children[0], 'footnote')
  const paragraph = ofType(note.children[1], 'paragraph')
  ofType(paragraph.children[0], 'text').value = 'new'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: input.replace('old', 'new'), diagnostics: [] })
})
