import { describe, expect, it } from 'vitest'
import { applyPatch, createEditorSession, diffTree, encodeEnvelope, encodeTree, parse, render, renderDiff,
  renderView, renderWithDiagnostics, renderWithDocumentTransforms, smartTypographyTree, treeFingerprint, treesEqual,
  write, writeDocument,
  writeWithDiagnostics, type EditorSnapshot } from '../public/index.ts'
import { exportDocument, toAnsi, toMarkdown, toPlainText } from '../public/export.ts'

// The compiler must reject mutation throughout the published snapshot view.
function checkSnapshotTypes(snapshot: EditorSnapshot): void {
  // @ts-expect-error snapshots do not expose mutable AST nodes
  snapshot.ast.children = []
  // @ts-expect-error nested AST positions are read-only
  snapshot.ast.children[0]!.pos!.startOffset = 0
  // @ts-expect-error mapped node ranges are read-only
  snapshot.nodes[0]!.start = 0
  // @ts-expect-error token ranges are read-only
  snapshot.nodes[0]!.tokens[0]!.end = 0
  // @ts-expect-error identity records are read-only
  snapshot.identity.nodes[0]!.path = ''
}
void checkSnapshotTypes

describe('editor snapshots are deeply read-only', () => {
  it('freezes every exposed record and preserves ordinary mutable parse trees', () => {
    const session = createEditorSession('# Heading')
    const snapshot = session.snapshot()
    expect(Object.isFrozen(snapshot.ast)).toBe(true)
    expect(Object.isFrozen(snapshot.ast.children)).toBe(true)
    expect(Object.isFrozen(snapshot.ast.children[0])).toBe(true)
    expect(Object.isFrozen(snapshot.ast.children[0]!.pos)).toBe(true)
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
    const copy = structuredClone(snapshot.ast)
    expect(render(snapshot.ast)).toContain('Heading')
    expect(renderWithDiagnostics(snapshot.ast).html).toContain('Heading')
    expect(renderWithDocumentTransforms(snapshot.ast, []).html).toContain('Heading')
    expect(renderView(snapshot.ast).children).toHaveLength(1)
    expect(write(snapshot.ast)).toContain('Heading')
    expect(writeWithDiagnostics(snapshot.ast).source).toContain('Heading')
    expect(writeDocument('html', snapshot.ast).output).toContain('Heading')
    expect(toMarkdown(snapshot.ast).output).toContain('Heading')
    expect(toPlainText(snapshot.ast).output).toContain('Heading')
    expect(toAnsi(snapshot.ast).output).toContain('Heading')
    expect(exportDocument('markdown', snapshot.ast).output).toContain('Heading')
    expect(encodeTree(snapshot.ast)).toContain('Heading')
    expect(encodeEnvelope(snapshot.ast)).toContain('Heading')
    expect(treesEqual(snapshot.ast, copy)).toBe(true)
    expect(diffTree(snapshot.ast, copy)).toEqual([])
    expect(applyPatch(snapshot.ast, [])).toEqual(copy)
    expect(treeFingerprint(snapshot.ast)).toBe(treeFingerprint(copy))
    expect(renderDiff(snapshot.ast, copy)).toContain('Heading')
    expect(smartTypographyTree(snapshot.ast).children).toHaveLength(1)
    expect(createEditorSession('# Heading', {}, snapshot.ast).snapshot().ast).toEqual(copy)
  })
})
