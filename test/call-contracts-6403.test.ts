import { describe, expect, it } from 'vitest'
import {
  CarveOptionError, CarveTreeError, createEditorSession, decodeTree, DEFAULT_DENIED_SCHEMES, encodeEnvelope, encodeTree,
  includeDependencies, isUrlAllowed, parse, parseWithLayout, render, renderDiff, renderWithDiagnostics,
  renderWithDocumentTransforms, stringOffsetOfByte, type DocumentNode,
} from '../public/index.ts'

function refusedWith(run: () => unknown, kind: new (...args: never[]) => Error): Error {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(kind)
    return error as Error
  }
  throw new Error('the call was not refused')
}

/** A tree from JSON without the fields resolution fills in: a heading id and a reference destination. */
function unresolvedTree(): DocumentNode {
  const tree = decodeTree(encodeTree(parse('# Title\n\nSee [Title][].\n\n[Title]: https://example.org\n', { positions: false })))
  const json = JSON.stringify(tree, function (this: Record<string, unknown>, key, value: unknown) {
    return key === 'generatedId' || (key === 'href' && this['type'] === 'link') ? undefined : value
  })
  return decodeTree(json)
}

describe('carve-js#6403: render calls leave a supplied tree unchanged (C2-T-055)', () => {
  const calls: [string, (tree: DocumentNode) => unknown][] = [
    ['render', (tree) => render(tree)],
    ['render with a heading shift', (tree) => render(tree, { headingShift: 1 })],
    ['renderWithDiagnostics', (tree) => renderWithDiagnostics(tree)],
    ['renderWithDocumentTransforms', (tree) => renderWithDocumentTransforms(tree, [])],
    ['renderWithDocumentTransforms with a shift', (tree) => renderWithDocumentTransforms(tree, [], { headingShift: 1 })],
    ['renderDiff (before)', (tree) => renderDiff(tree, parse('# Title\n'))],
    ['renderDiff (after)', (tree) => renderDiff(parse('# Other\n'), tree)],
  ]
  for (const [name, call] of calls) it(name, () => {
    const tree = unresolvedTree()
    const before = JSON.stringify(tree)
    call(tree)
    expect(JSON.stringify(tree)).toBe(before)
  })

  it('renders an unfrozen tree as its frozen twin', () => {
    const tree = unresolvedTree()
    const frozen = unresolvedTree()
    Object.freeze(frozen)
    expect(render(tree)).toBe(render(frozen))
    expect(renderDiff(tree, parse('# Title\n'))).toBe(renderDiff(frozen, parse('# Title\n')))
  })

  it('renderDiff checks its options and trees whether or not they are frozen', () => {
    refusedWith(() => renderDiff(parse('a\n'), parse('b\n'), { bogus: 1 } as never), CarveOptionError)
    refusedWith(() => renderDiff({ type: 'bogus' } as never, parse('b\n')), CarveTreeError)
  })
})

describe('carve-js#6403: positions: false', () => {
  it('parseWithLayout returns the tree parse returns for the same options (C2-T-005)', () => {
    for (const source of ['# Title\n\n- a\n- b\n\n> quote _x_\n', '| a | b |\n| 1 | 2 |\n', 'para[^n]\n\n[^n]: note\n']) {
      const { tree, layout } = parseWithLayout(source, { positions: false })
      expect(tree).toEqual(parse(source, { positions: false }))
      expect(JSON.stringify(tree)).not.toContain('"pos"')
      expect(layout).toEqual(parseWithLayout(source).layout)
    }
  })

  it('CC-055, CC-056: positions do not move a comment before a continuation row', () => {
    for (const source of ['| a |\n%% x\n+ b |\n', '| a | %% x\n+ b |\n', '> | a |\n> %% x\n> + b |\n']) {
      const positioned = JSON.stringify(parse(source), (key, value: unknown) => key === 'pos' ? undefined : value)
      expect(JSON.stringify(parse(source, { positions: false }))).toBe(positioned)
      expect(parseWithLayout(source, { positions: false }).tree).toEqual(parse(source, { positions: false }))
    }
  })

  it('parseWithLayout keeps positions by default', () => {
    expect(parseWithLayout('a\n').tree).toEqual(parse('a\n'))
  })

  it('createEditorSession refuses positions: false instead of overriding it', () => {
    expect(refusedWith(() => createEditorSession('a\n', { positions: false } as never), CarveOptionError))
      .toMatchObject({ option: 'positions' })
    expect(createEditorSession('a\n', { positions: true }).snapshot().source).toBe('a\n')
  })
})

describe('carve-js#6403: helper arguments are checked', () => {
  it('stringOffsetOfByte refuses an offset outside the source, as positionOf does', () => {
    for (const offset of [-5, 4, 99, 1.5, Number.NaN]) {
      expect(refusedWith(() => stringOffsetOfByte('abc', offset), CarveOptionError)).toMatchObject({ option: 'offset' })
    }
    expect(stringOffsetOfByte('abc', 3)).toBe(3)
    expect(stringOffsetOfByte('äb', 1)).toBe(0)
  })

  it('isUrlAllowed refuses a policy the urlPolicy option refuses', () => {
    expect(refusedWith(() => isUrlAllowed('https://a', { allow: ['https'], deny: ['ftp'] }), CarveOptionError))
      .toMatchObject({ option: 'urlPolicy' })
    refusedWith(() => isUrlAllowed('https://a', { bogus: [] } as never), CarveOptionError)
    refusedWith(() => isUrlAllowed(1 as never), CarveOptionError)
    expect(isUrlAllowed('https://a', { allow: ['https'] })).toBe(true)
  })

  it('encodeTree and encodeEnvelope refuse an invalid tree', () => {
    refusedWith(() => encodeTree({ type: 'bogus' } as never), CarveTreeError)
    refusedWith(() => encodeEnvelope({ type: 'bogus' } as never), CarveTreeError)
    const tree = parse('a\n')
    expect(decodeTree(encodeTree(tree))).toEqual(tree)
  })

  it('includeDependencies refuses an unknown option and an invalid tree', () => {
    refusedWith(() => includeDependencies(parse('a\n'), { bogus: 1 } as never), CarveOptionError)
    refusedWith(() => includeDependencies(parse('a\n'), { ranges: 'yes' } as never), CarveOptionError)
    refusedWith(() => includeDependencies({ type: 'bogus' } as never), CarveTreeError)
    expect(includeDependencies(parse('a\n'), { ranges: true })).toEqual([])
  })

  it('the default deny list cannot be changed', () => {
    expect(Object.isFrozen(DEFAULT_DENIED_SCHEMES)).toBe(true)
    expect(() => { (DEFAULT_DENIED_SCHEMES as string[]).length = 0 }).toThrow(TypeError)
    expect(isUrlAllowed('javascript:x')).toBe(false)
  })
})
