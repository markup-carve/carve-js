import { describe, expect, it } from 'vitest'
import { assessTablePreservation, CarveOptionError, createEditorSession, createIncrementalLintSession, createReversibleTreePatch,
  createSourcePatch, createStreamingSession, lint, mergeTree, parseWithLayout, renderWithTablePreservation, summarizeTreeChanges,
  type IncrementalLintSession, type LintOptions, type ReadonlyDocumentNode, type ReversibleTreePatch, type StreamingSnapshot,
  type TreeChange } from '../public/index.ts'
import * as api from '../public/index.ts'
import { includes } from './support/includes.ts'

// Session results name their tree `tree` and hand it out read-only.
function checkSnapshotTrees(streaming: StreamingSnapshot): void {
  // @ts-expect-error a streaming snapshot owns its tree (C2-T-057)
  streaming.tree.children = []
  const editor = createEditorSession('a').snapshot()
  const tree: ReadonlyDocumentNode = editor.tree
  void tree
  // @ts-expect-error the editor snapshot has no `ast` field
  void editor.ast
}
void checkSnapshotTrees

// The tree tools accept a frozen snapshot tree without a cast and declare their results.
function checkReaders(tree: ReadonlyDocumentNode, layout: ReturnType<typeof parseWithLayout>['layout']): void {
  mergeTree(tree, tree, tree)
  createSourcePatch({ source: 'a', tree, layout }, tree)
  assessTablePreservation(tree, 'markdown')
  renderWithTablePreservation(tree, 'plain')
  const patch: ReversibleTreePatch = createReversibleTreePatch(tree, tree)
  const changes: TreeChange[] = summarizeTreeChanges(tree, tree)
  void patch
  void changes
}
void checkReaders

describe('incremental lint sessions (carve-js#6404)', () => {
  it('are made by a factory; the class is not exported', () => {
    expect('IncrementalLintSession' in api).toBe(false)
    const session: IncrementalLintSession = createIncrementalLintSession()
    expect(session.analyze('a\n').diagnostics).toEqual(lint('a\n'))
  })

  it('refuse unknown and invalid options when created', () => {
    expect(() => createIncrementalLintSession({ bogus: 1 } as LintOptions)).toThrow(CarveOptionError)
    expect(() => createIncrementalLintSession({ upgrade: 'yes' } as unknown as LintOptions)).toThrow(CarveOptionError)
    expect(() => createIncrementalLintSession(null as unknown as LintOptions)).toThrow(CarveOptionError)
    expect(() => createIncrementalLintSession({ includes: { depth: 1 } } as unknown as LintOptions)).toThrow(CarveOptionError)
    expect(() => createIncrementalLintSession({ extensions: [{}] } as unknown as LintOptions)).toThrow(CarveOptionError)
  })

  it('keep their own copy of an include config', () => {
    const config = includes({ 'a.crv': '**child**\n' })
    const source = '{{ a.crv }}\n'
    const session = createIncrementalLintSession({ includes: config })
    const before = session.analyze(source).diagnostics
    expect(before.some((entry) => entry.file === 'a.crv')).toBe(true)
    config.resolver = includes({ 'a.crv': 'plain\n' }).resolver
    session.reset()
    expect(session.analyze(source).diagnostics).toEqual(before)
  })

  it('keep their own copy of the options', () => {
    const source = '**bold** <b>x</b>\n'
    const rules: NonNullable<LintOptions['rules']> = {}
    const options: LintOptions = { rules }
    const session = createIncrementalLintSession(options)
    const before = session.analyze(source).diagnostics
    expect(before.length).toBeGreaterThan(0)
    for (const finding of before) rules[finding.code as keyof typeof rules] = 'off'
    options.upgrade = true
    session.reset()
    expect(session.analyze(source).diagnostics).toEqual(before)
  })
})

describe('session trees are read-only and named tree', () => {
  it('editor snapshots expose `tree`, deeply frozen', () => {
    const snapshot = createEditorSession('# Heading\n').snapshot()
    expect(Object.keys(snapshot)).toContain('tree')
    expect(Object.keys(snapshot)).not.toContain('ast')
    expect(Object.isFrozen(snapshot.tree.children[0])).toBe(true)
  })

  it('a frozen editor tree goes through every tree tool', () => {
    const source = '|= a |= b |\n| 1 | 2 |\n'
    const tree = createEditorSession(source).snapshot().tree
    const { layout } = parseWithLayout(source)
    expect(mergeTree(tree, tree, tree).status).toBe('merged')
    expect(assessTablePreservation(tree, 'markdown').totalDiagnostics).toBeGreaterThanOrEqual(0)
    expect(renderWithTablePreservation(tree, 'plain').output).toContain('1')
    expect(createReversibleTreePatch(tree, tree).forward).toEqual([])
    expect(summarizeTreeChanges(tree, tree)).toEqual([])
    expect(createSourcePatch({ source, tree: parseWithLayout(source).tree, layout }, tree).status).toBe('ready')
  })

  it('streaming snapshots keep the tree type of the session', () => {
    const session = createStreamingSession()
    const tree: ReadonlyDocumentNode = session.append('a\n').tree
    expect(tree.children).toHaveLength(1)
  })
})
