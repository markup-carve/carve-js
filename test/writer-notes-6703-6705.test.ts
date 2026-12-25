import { describe, expect, it } from 'vitest'
import { type DocumentNode, formatWithDiagnostics, parse, parseWithLayout, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const text = (value: string) => ({ type: 'text' as const, value })

describe('C2-I-089, C2-W-125: a closer that ends a pending note before a collapsed caret label (#6703)', () => {
  it.each([
    ['^[[\\]*^*[^][^][]', '^[[]*^*\\[^\\][^][]\n'],
    ['^[*[\\^]{}[]\\[[^][]*', '^[*[\\^]{}\\[\\]\\[[^][]*\n'],
    ['^[*[]\\[[^][]*', '^[*\\[\\]\\[[^][]*\n'],
    ['^[*x[]\\[[^][]*', '^[*x\\[\\]\\[[^][]*\n'],
    ['^[*^[\\][^]\\[\\][^][]', '^[*^[\\]\\[^\\][][^][]\n'],
  ])('writes the tree of %j', (source, expected) => {
    const tree = parse(source)
    expect(writeWithDiagnostics(tree)).toMatchObject({ source: expected, diagnostics: [] })
    expect(treesEqual(parse(expected), tree)).toBe(true)
  })
})

describe('C2-W-146: lint escapes of a lossy tree stand in the text (#6703)', () => {
  const caps = (value: string) => ({ type: 'small_caps' as const, children: [text(value)] })
  const settles = (tree: DocumentNode, expected: string): void => {
    const written = writeWithDiagnostics(tree)
    expect(written.source).toBe(expected)
    expect(written.diagnostics.every(entry => entry.code === 'structure-unspellable')).toBe(true)
    expect(formatWithDiagnostics(expected).source).toBe(expected)
  }

  it('does not take a group label for the text below it', () => {
    settles({ ...parse(''), children: [{ type: 'div', groupLabel: '_x_', children: [
      { type: 'paragraph', children: [caps('_x_'), caps('_x_')] }] }] }, '::: [_x_]\n\\_x__x_\n:::\n')
  })

  it('reads the fallbacks of extensions without a source as one run of text', () => {
    const extension = (value: string) => ({ type: 'inline_extension' as const, name: 'org.example.x', version: '1', children: [],
      fallback: [text(value)] })
    settles({ ...parse(''), extensions: [{ name: 'org.example.x', version: '1', required: false, slots: [] }], children: [
      { type: 'paragraph', children: [extension('`'), extension('_x_'), extension('` '), text('_x_ <b>')] }] },
    '\\`\\_x_\\` \\_x_ \\<b>\n')
  })
})

describe('C2-W-088: lazy lines behind a protected arrow (#6705)', () => {
  const note = '[^a]: *a \\---->\n{*\n- (*\n'

  it.each([`top\n\n${note}`, `[^b]: other\n {*\n- (*\n\n${note}`, `[^é]: é\n {*\n- (*\n\n${note}`])(
    'keeps them where the block before was deleted from a tree without positions: %j', source => {
      const { tree, layout } = parseWithLayout(source, { positions: false })
      tree.children.shift()
      expect(writeWithDiagnostics(tree, { layout })).toMatchObject({ source: note, diagnostics: [] })
    })

  it('leaves the lines of a braced comment alone in a tree without positions', () => {
    const { tree, layout } = parseWithLayout('[^a]: *a {% hi\n there %}\n{*\n- (*\n', { positions: false })
    const { source } = writeWithDiagnostics(tree, { layout })
    expect(formatWithDiagnostics(source).source).toBe(source)
  })

  it.each(['[^é]: *a \\---->', '[^a]: *a \\----> ![b\nc](u)', '[^é]: *a \\----> `b\nc`'])(
    'drops the plus form beside them behind %j', head => {
      const source = `${head}\n{*\n- (*\n\n  - +\nx\n`
      const expected = `${head}\n{*\n- (*\n\n  - x\n`
      for (const normalize of [false, true]) {
        expect(formatWithDiagnostics(source, { normalize })).toMatchObject({ source: expected, diagnostics: [] })
      }
      expect(formatWithDiagnostics(expected).source).toBe(expected)
    })
})

describe('C2-W-125: a line escape inside a pair keeps the pair bare (#6705)', () => {
  it.each([
    '[^a]: *a\n  \\- b*\n\n  | \\ |\n  + *x* |\n  | a\\|b |\n',
    '[^a]: *a\n  \\- b*\n\n  | a\\|b |\n',
    '[^a]: *a\n  \\- b*\n',
  ])('leaves %j unchanged', source => {
    for (const normalize of [false, true]) {
      expect(formatWithDiagnostics(source, { normalize })).toMatchObject({ source, diagnostics: [] })
    }
  })

  it('formats normalized output to itself', () => {
    const { source } = formatWithDiagnostics('[^a]: *a\n- b*\n\n  | \\   |\n  + *x* |\n  | a\\|b |\n', { normalize: true })
    expect(formatWithDiagnostics(source).source).toBe(source)
  })
})

it('C2-W-161: reads the source of a group once where no plus form rejected it (#6705)', () => {
  const { tree, layout } = parseWithLayout('a *b* c\n')
  const [paragraph] = tree.children
  if (paragraph?.type !== 'paragraph') throw new Error('no paragraph')
  paragraph.children.push({ type: 'strong', children: [{ type: 'strong', children: [] }] })
  const { output, stats } = writeTreeWithStats(tree, { layout })
  expect(output.diagnostics.map(entry => entry.code)).toContain('structure-unspellable')
  // The nested pair is left out with the outer one, so no mark needs a repair and nothing is read again.
  expect(stats.parses).toBe(1)
})
