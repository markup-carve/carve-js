import { expect, it } from 'vitest'
import { format, formatWithDiagnostics, parse, parseWithLayout, treesEqual, writeWithDiagnostics, type Node } from '../public/index.ts'

const LAZY = '[^a]: *a\n{*\n- (*\n\n'

it.each([
  [LAZY + '  | %% a |\n  + b |\n\n  - +\nx\n', LAZY + '  | %% a |\n  + b |\n\n  - x\n'],
  [LAZY + '  | %% a |\n  + b |\n', LAZY + '  | %% a |\n  + b |\n'],
  [LAZY + '  | %% a |\n  + b |\n\n  | x |\n  + y |\n', LAZY + '  | %% a |\n  + b |\n\n  | x y |\n'],
])('keeps lazy lines and required rows together when normalizing %j', (source, expected) => {
  expect(formatWithDiagnostics(source, { normalize: true })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(treesEqual(parse(source), parse(expected))).toBe(true)
})

it('writes lint escapes below a recovered row span in both modes', () => {
  const source = '| %% a |\n| ^ |\n+ b |\n| ~~c~~ |\n'
  const expected = '| %% a |\n| ^ |\n+ b |\n| \\~\\~c~~ |\n'
  expect(format(source)).toBe(expected)
  expect(format(source, { normalize: true })).toBe(expected)
  expect(format(expected, { normalize: true })).toBe(expected)
  expect(treesEqual(parse(source), parse(expected))).toBe(true)
})

function editSpan(node: Node): void {
  if (node.type === 'span') node.children = [{ type: 'text', value: '~~edited~~' }]
  else if ('children' in node) node.children?.forEach(editSpan)
}

it.each([true, false])('escapes an edited sibling of a lazy paragraph with positions %j', positions => {
  const { tree, layout } = parseWithLayout(LAZY + '  | [abc]{} |\n', { positions })
  editSpan(tree)
  const expected = LAZY + '  | [\\~\\~edited~~]{} |\n'
  expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: expected, diagnostics: [] })
  expect(format(expected)).toBe(expected)
  expect(treesEqual(parse(expected), tree)).toBe(true)
})

it.each([undefined, 'de'])('reads an atom back when the object prototype holds lang %j', value => {
  const { tree, layout } = parseWithLayout('\\---->\n')
  Object.defineProperty(Object.prototype, 'lang', { value, writable: true, configurable: true })
  try {
    expect(() => writeWithDiagnostics(tree, { layout })).not.toThrow()
    if (value === undefined) expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: '\\---->\n', diagnostics: [] })
  } finally {
    Reflect.deleteProperty(Object.prototype, 'lang')
  }
})

// These shapes have no lazy prefix recovery yet, so the authored plus form stays.
it.each([
  '[^é]: *a \\---->\n{*\n- (*\n\n  - +\nx\n',
  '[^a]: *a \\----> ![b\nc](u)\n{*\n- (*\n\n  - +\nx\n',
])('keeps the tree where only the authored plus form reads back in %j', source => {
  expect(formatWithDiagnostics(source)).toMatchObject({ source, diagnostics: [] })
  expect(formatWithDiagnostics(source, { normalize: true })).toMatchObject({ source, diagnostics: [] })
})
