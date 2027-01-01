// C2-W-117: no source spells the extensions that a tree declares, so a declaration that nothing in the tree uses is
// reported (carve#8935).
import { describe, expect, it } from 'vitest'
import type { DocumentNode, ExtensionDeclaration } from '../src/ast.ts'
import { tabs } from '../public/extensions.ts'
import { createSourcePatch, formatWithDiagnostics, parse, parseWithLayout, write, writeWithDiagnostics } from '../src/index.ts'
import { documentOf, paragraph } from './support/tree.ts'

const NOTES: ExtensionDeclaration = { name: 'org.example.notes', version: '1', required: false, slots: [] }
const LOSS = 'field-unspellable /extensions'
const TABS = '::: tabs\n::: tab "A"\na\n:::\n:::\n'

const hi = (extensions: ExtensionDeclaration[], more: Partial<DocumentNode> = {}): DocumentNode =>
  ({ ...documentOf(paragraph({ type: 'text', value: 'hi' })), extensions, ...more })

function written(tree: DocumentNode, options?: Parameters<typeof writeWithDiagnostics>[1]): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree, options)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

describe('the extension list of a supplied document', () => {
  it('is reported once', () => {
    expect(written(hi([NOTES]))).toEqual(['hi\n', [LOSS]])
    expect(written(hi([NOTES, { ...NOTES, name: 'org.example.other' }]))).toEqual(['hi\n', [LOSS]])
    expect(() => write(hi([NOTES]))).toThrow('without a loss report')
  })

  it('is no loss where it is empty or holds the ignored namespaces', () => {
    expect(written(hi([]))).toEqual(['hi\n', []])
    expect(written(hi([{ ...NOTES, name: 'carve.source' }]))).toEqual(['hi\n', []])
  })

  it('stands in front of the losses of the blocks', () => {
    const tree = hi([NOTES])
    tree.children.push(paragraph({ type: 'soft_break' }))
    expect(written(tree)[1][0]).toBe(LOSS)
    expect(written(tree)[1]).toHaveLength(2)
  })

  it('C2-W-167: is reported beside the root data that uses the name', () => {
    expect(written(hi([NOTES], { data: { 'org.example.notes': { a: 1 } } })))
      .toEqual(['hi\n', [LOSS, 'field-unspellable /data/org.example.notes']])
  })

  it('is no loss in a parsed tree whose source declares it again', () => {
    const extensions = tabs().extensions
    const tree = parse(TABS, { extensions })
    expect(tree.extensions?.length).toBeGreaterThan(0)
    const [source, losses] = written(tree, { extensions })
    expect(losses).toEqual([])
    expect(parse(source, { extensions }).extensions).toEqual(tree.extensions)
    expect(written(tree)[1]).toEqual([])
    expect(formatWithDiagnostics(TABS, { extensions }).diagnostics).toEqual([])
  })

  it('is reported beside a parsed list', () => {
    const extensions = tabs().extensions
    const tree = parse(TABS, { extensions })
    const own = tree.extensions ?? []
    expect(written({ ...tree, extensions: [...own, NOTES] }, { extensions })[1]).toEqual([LOSS])
  })

  it('C2-W-167: is reported where the parse of the written source with the same extensions declares an entry otherwise', () => {
    const extensions = tabs().extensions
    const tree = parse(TABS, { extensions })
    const [own, ...rest] = tree.extensions!
    const changed = (fields: Partial<ExtensionDeclaration>): [string, string[]] =>
      written({ ...tree, extensions: [{ ...own!, ...fields }, ...rest] }, { extensions })
    const source = write(tree, { extensions })
    expect(own!.slots.length).toBeGreaterThan(0)
    expect(changed({})).toEqual([source, []])
    expect(changed({ required: true })).toEqual([source, [LOSS]])
    expect(changed({ slots: [...own!.slots, 'more'] })).toEqual([source, [LOSS]])
  })

  it('C2-W-167: is no loss for a source form that a writer without the extension writes', () => {
    const tree = parse(TABS, { extensions: tabs().extensions })
    const extensions = tree.extensions!.map((entry) => ({ ...entry, required: false, slots: [...entry.slots].reverse() }))
    expect(written({ ...tree, extensions })[1]).toEqual([])
  })

  it('does not stop a source patch of another block', () => {
    const extensions = tabs().extensions
    const source = `${TABS}\nold\n`
    const { tree, layout } = parseWithLayout(source, { extensions })
    const target = structuredClone(tree)
    target.children[1] = paragraph({ type: 'text', value: 'new' }, { type: 'soft_break' }, { type: 'text', value: 'line' })
    expect(createSourcePatch({ source, tree, layout }, target, { extensions }).status).toBe('ready')
  })

  it.each(['carve.source', 'carve.style', 'carve.annotation', 'carve.range'])('is not reported for %s, which the writer ignores', (name) => {
    const tree = parse('a\n')
    expect(written({ ...tree, extensions: [{ ...NOTES, name }] })[1]).toEqual([])
  })

  it('is reported for another version of carve.range', () => {
    expect(written(hi([{ ...NOTES, name: 'carve.range', version: '2' }]))).toEqual(['hi\n', [LOSS]])
  })
})
