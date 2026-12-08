import { describe, expect, it } from 'vitest'
import { applyPatch, CarveOptionError, CarveTreeError, createEditorSession, diffTree, encodeEnvelope, encodeTree, parse, render, renderDiff,
  renderView, renderWithDiagnostics, renderWithDocumentTransforms, smartTypographyTree, treeFingerprint, treesEqual,
  write, writeDocument,
  writeWithDiagnostics, type DocumentNode, type EditorSnapshot, type RenderOptions, type Writer } from '../public/index.ts'
import { exportDocument, toAnsi, toMarkdown, toPlainText } from '../public/export.ts'

// The compiler must reject mutation throughout the published snapshot view.
function checkSnapshotTypes(snapshot: EditorSnapshot): void {
  // @ts-expect-error snapshots do not expose mutable AST nodes
  snapshot.tree.children = []
  // @ts-expect-error nested AST positions are read-only
  snapshot.tree.children[0]!.pos!.startOffset = 0
  // @ts-expect-error mapped node ranges are read-only
  snapshot.nodes[0]!.start = 0
  // @ts-expect-error token ranges are read-only
  snapshot.nodes[0]!.tokens[0]!.end = 0
  // @ts-expect-error identity records are read-only
  snapshot.identity.nodes[0]!.path = ''
}
void checkSnapshotTypes

// @ts-expect-error a mutable-input writer cannot be registered as a read-only writer
const mutableWriter: Writer = { target: 'mutable', write: (document: DocumentNode) => ({
  output: String(document.children.length), diagnostics: [],
}) }
void mutableWriter

describe('editor snapshots are deeply read-only', () => {
  it('freezes every exposed record and preserves ordinary mutable parse trees', () => {
    const session = createEditorSession('# Heading')
    const snapshot = session.snapshot()
    expect(Object.isFrozen(snapshot.tree)).toBe(true)
    expect(Object.isFrozen(snapshot.tree.children)).toBe(true)
    expect(Object.isFrozen(snapshot.tree.children[0])).toBe(true)
    expect(Object.isFrozen(snapshot.tree.children[0]!.pos)).toBe(true)
    expect(Object.isFrozen(snapshot.nodes)).toBe(true)
    expect(Object.isFrozen(snapshot.nodes[0])).toBe(true)
    expect(Object.isFrozen(snapshot.nodes[0]!.tokens)).toBe(true)
    expect(Object.isFrozen(snapshot.nodes[0]!.tokens[0])).toBe(true)
    expect(Object.isFrozen(snapshot.identity)).toBe(true)
    expect(Object.isFrozen(snapshot.identity.nodes)).toBe(true)
    expect(Object.isFrozen(snapshot.identity.nodes[0])).toBe(true)
    expect(() => Object.assign(snapshot.nodes[0]!, { start: 99 })).toThrow(TypeError)
    expect(() => Object.assign(snapshot.identity.nodes[0]!, { path: '' })).toThrow(TypeError)
    expect(session.update([{ from: 2, to: 9, insert: 'Title' }]).changedPaths).toContain('/children/0')
    const ordinary = parse('# Heading')
    expect(Object.isFrozen(ordinary.children[0])).toBe(false)
  })

  it('passes a frozen snapshot tree to every read-only public reader', () => {
    const snapshot = createEditorSession('# Heading').snapshot()
    const copy = structuredClone(snapshot.tree)
    expect(render(snapshot.tree)).toContain('Heading')
    expect(renderWithDiagnostics(snapshot.tree).html).toContain('Heading')
    expect(renderWithDocumentTransforms(snapshot.tree, []).html).toContain('Heading')
    expect(renderView(snapshot.tree).children).toHaveLength(1)
    expect(write(snapshot.tree)).toContain('Heading')
    expect(writeWithDiagnostics(snapshot.tree).source).toContain('Heading')
    expect(writeDocument('html', snapshot.tree).output).toContain('Heading')
    expect(toMarkdown(snapshot.tree).output).toContain('Heading')
    expect(toPlainText(snapshot.tree).output).toContain('Heading')
    expect(toAnsi(snapshot.tree).output).toContain('Heading')
    expect(exportDocument('markdown', snapshot.tree).output).toContain('Heading')
    expect(encodeTree(snapshot.tree)).toContain('Heading')
    expect(encodeEnvelope(snapshot.tree)).toContain('Heading')
    expect(treesEqual(snapshot.tree, copy)).toBe(true)
    expect(diffTree(snapshot.tree, copy)).toEqual([])
    expect(applyPatch(snapshot.tree, [])).toEqual(copy)
    expect(treeFingerprint(snapshot.tree)).toBe(treeFingerprint(copy))
    expect(renderDiff(snapshot.tree, copy)).toContain('Heading')
    expect(smartTypographyTree(snapshot.tree).children).toHaveLength(1)
    expect(createEditorSession('# Heading', {}, snapshot.tree).snapshot().tree).toEqual(copy)
  })

  it('writes frozen trees when temporary whitespace normalization is needed', () => {
    const tree = parse('alpha')
    const paragraph = tree.children[0]!
    if (paragraph.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('test shape changed')
    paragraph.children[0].value = 'alpha '
    Object.freeze(paragraph.children[0])
    Object.freeze(paragraph.children)
    Object.freeze(paragraph)
    Object.freeze(tree.children)
    Object.freeze(tree)
    expect(write(tree)).toBe('alpha\n')
    expect(writeWithDiagnostics(tree).source).toBe('alpha\n')
    expect(writeDocument('carve', tree).output).toBe('alpha\n')
  })

  it('validates a frozen supplied tree before trying to clone it', () => {
    const tree = parse('alpha')
    const paragraph = tree.children[0]!
    if (paragraph.type !== 'paragraph' || paragraph.children[0]?.type !== 'text') throw new Error('test shape changed')
    Object.assign(paragraph.children[0], { value: () => 'invalid' })
    Object.freeze(tree)
    expect(() => render(tree)).toThrow(CarveTreeError)
    expect(() => renderWithDiagnostics(tree)).toThrow(CarveTreeError)
    expect(() => renderDiff(tree, parse('beta'))).toThrow(CarveTreeError)
  })

  it('validates render options before examining frozen trees for a diff', () => {
    const snapshot = createEditorSession('alpha').snapshot()
    const options: RenderOptions = {
      // @ts-expect-error invalid extension supplied to verify the runtime error
      extensions: 'invalid',
    }
    expect(() => renderDiff(snapshot.tree, parse('beta'), options)).toThrow(CarveOptionError)
  })
})
