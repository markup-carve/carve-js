import { describe, expect, it } from 'vitest'
import { createEditorSession, parse, type EditorSnapshot } from '../public/index.ts'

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
})
