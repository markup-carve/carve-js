import { describe, expect, it } from 'vitest'
import { parseWithLayout, parseWithLayoutForLint } from '../src/api.ts'
import type { Block, DocumentNode } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import type { SourceLayout } from '../src/layout.ts'
import { createIncrementalLintSession } from '../lint/incremental.ts'
import { authoredFacts, lint, prepareLint } from '../lint/lint.ts'
import type { AuthoredFacts } from '../lint/types.ts'

// markup-carve/carve-php#8033: a transform can drop, move or repeat the containers and comments of the source.

type Made = { children: Block[], fallback: Block[], slots?: Record<string, Block[]> }

const SHAPES: Record<string, (core: Block, children: Block[]) => Made> = {
  core: (core) => ({ children: [], fallback: [core] }),
  'children and core': (core, children) => ({ children, fallback: [core] }),
  children: (_core, children) => ({ children, fallback: [] }),
  'slot and core': (core, children) => ({ children: [], fallback: [core], slots: { body: children } }),
  'slot and children': (_core, children) => ({ children: [], fallback: children, slots: { body: children } }),
  'last child': (_core, children) => ({ children: [], fallback: children.slice(-1) }),
  nothing: () => ({ children: [], fallback: [] }),
}

const CLAIMED = [['a'], ['b'], ['a', 'b'], ['note'], ['a', 'b', 'note']]

function extension(name: string, shape: string): ExtensionDefinition {
  return {
    name: `acme.${name}`, version: '1', matcher: { form: 'div', name }, props: {}, slots: { body: { kind: 'block', optional: true } },
    transform: (claim) => {
      if (claim.form !== 'div') return null
      return { type: 'block_extension', name: `acme.${name}`, version: '1', ...SHAPES[shape]!(claim.node, claim.body) }
    },
  }
}

const CODE = 'colon-fence-length-mismatch'

function findings(source: string, extensions?: ExtensionDefinition[], code = CODE): [number, number, string][] {
  return lint(source, extensions === undefined ? {} : { extensions }).filter((entry) => entry.code === code)
    .map((entry) => [entry.range!.startOffset, entry.range!.endOffset, entry.message])
}

function forEachClaim(run: (extensions: ExtensionDefinition[], label: string) => void): void {
  for (const shape of Object.keys(SHAPES)) {
    for (const names of CLAIMED) run(names.map((name) => extension(name, shape)), `${shape} of ${names.join(', ')}`)
  }
}

const SOURCES: Record<string, [string, [number, number][]]> = {
  'a around b': [':::: a\n::: b\nx\n:::\n::::', []],
  'note around b': [':::: note\n::: b\nx\n:::\n::::', []],
  'a around note': [':::: a\n::: note\nx\n:::\n::::', []],
  'a around a': [':::: a\n::: a\nx\n:::\n::::', []],
  'three deep': ['::::: a\n:::: b\n::: a\nx\n:::\n::::\n:::::', []],
  'three deep with a note': ['::::: a\n:::: note\n::: b\nx\n:::\n::::\n:::::', []],
  'text around the inner container': [':::: a\np\n\n::: b\nx\n:::\n\nq\n::::', []],
  'two inner containers': [':::: a\n::: b\nx\n:::\n::: b\ny\n:::\n::::', []],
  'an anonymous container': [':::: a\n:::\nx\n:::\n::::', []],
  'a line block': [':::: a\n::: |\nx\n:::\n::::', []],
  'in a list item': ['- i\n\n  :::: a\n  ::: b\n  x\n  :::\n  ::::', []],
  'in a quote': ['> :::: a\n> ::: b\n> x\n> :::\n> ::::', []],
  'around a quote': [':::: a\n> ::: b\n> x\n> :::\n\nq\n::::', []],
  'behind non-ASCII text': ['ä€😀\n\n:::: a\n::: b\nx\n:::\n::::', []],
  'with CRLF line ends': [':::: a\r\n::: b\r\nx\r\n:::\r\n::::', []],
  'a colon run in code': [':::: a\n```\n:::\n```\n\nq\n::::', []],
  'a colon run in a block comment': [':::: a\n%%%\n:::\n%%%\n\nq\n::::', []],
  'a short closer': [':::: a\nx\n:::\ny\n::::', [[15, 19]]],
  'a short closer after an inner container': [':::: a\n::: b\nx\n:::\ny\n:::\nz\n::::', [[27, 31]]],
  'a short closer three deep': ['::::: note\n:::: a\n::: b\nx\n:::\ny\n:::\nz\n::::\n:::::', [[38, 42], [43, 48]]],
  'a short closer in a list item': ['- i\n\n  :::: a\n  x\n  :::\n  y\n  ::::', [[30, 34]]],
  'a short closer in a quote': ['> :::: a\n> x\n> :::\n> y\n> ::::', [[25, 29]]],
  'a short closer at the end': [':::: a\nx\n:::', [[9, 12]]],
  'a short closer behind non-ASCII text': ['ä€\n\n:::: a\nx\n:::', [[16, 19]]],
  'a long closer': ['::: a\nx\n::::', [[8, 12]]],
  'a closer of the outer container': ['::: a\n:::: b\nx\n:::', [[15, 18]]],
}

describe('colon fences below a host extension', () => {
  for (const [label, [source, ranges]] of Object.entries(SOURCES)) {
    it(`reports what lint without an extension does: ${label}`, () => {
      const expected = findings(source)
      expect(expected.map(([start, end]) => [start, end])).toEqual(ranges)
      forEachClaim((extensions, claim) => { expect(findings(source, extensions), claim).toEqual(expected) })
    })
  }

  it('reports an attribute line before the closer of a claimed container', () => {
    const source = ':::: a\n::: b\nx\n\n{.c}\n:::\n::::'
    const expected = findings(source, undefined, 'unattached-block-attribute')
    expect(expected).toHaveLength(1)
    for (const shape of ['core', 'children and core', 'children']) {
      expect(findings(source, [extension('b', shape)], 'unattached-block-attribute'), shape).toEqual(expected)
    }
  })

  it('gives the same through a prepared handle and an incremental session', () => {
    for (const source of [':::: a\n::: b\nx\n:::\n\nq\n::::', ':::: a\n::: b\nx\n:::\ny\n:::\nz\n::::']) {
      const options = { extensions: [extension('a', 'last child')] }
      const expected = lint(source, options)
      const prepared = prepareLint(source, options)
      expect(lint(prepared)).toEqual(expected)
      expect(lint(prepared)).toEqual(expected)
      const session = createIncrementalLintSession(options)
      session.analyze(`${source}\n\np`)
      expect(session.analyze(`${source}\n\npq`).diagnostics).toEqual(lint(`${source}\n\npq`, options))
      expect(session.analyze(source).diagnostics).toEqual(expected)
    }
  })
})

describe('suppression comments below a host extension', () => {
  const controls: Record<string, [string, number]> = {
    'disable-next-line': [`:::: a\n::: b\nx\n%% carve-lint-disable-next-line ${CODE}\n::::\n::::`, 0],
    'disable-next-line of every rule': [':::: a\n::: b\nx\n%% carve-lint-disable-next-line\n::::\n::::', 0],
    'disable-next-line of another rule': [':::: a\n::: b\nx\n%% carve-lint-disable-next-line hard-tab\n::::\n::::', 1],
    'disable': [`:::: a\n%% carve-lint-disable ${CODE}\n\nx\n:::\ny\n::::`, 0],
    'disable and enable': [`:::: a\n%% carve-lint-disable ${CODE}\n%% carve-lint-enable ${CODE}\n\nx\n:::\ny\n::::`, 1],
    'disable for the rest of the document': [`::: a\n%% carve-lint-disable ${CODE}\n:::\n\n:::: c\nx\n:::`, 0],
    'enable in a claimed container': [
      `%% carve-lint-disable ${CODE}\n\n::: a\n%% carve-lint-enable ${CODE}\n:::\n\n:::: c\nx\n:::`, 1],
  }
  for (const [label, [source, count]] of Object.entries(controls)) {
    it(`keeps ${label}`, () => {
      const expected = findings(source)
      expect(expected).toHaveLength(count)
      forEachClaim((extensions, claim) => { expect(findings(source, extensions), claim).toEqual(expected) })
    })
  }

  it('keeps disable-line, which stands on the line of the finding', () => {
    const line = 'a\u202Eb %% carve-lint-disable-line bidi-control-in-source'
    const code = 'bidi-control-in-source'
    expect(findings(`::: a\n${line.slice(0, 3)}\n:::`, undefined, code)).toHaveLength(1)
    expect(findings(`::: a\n${line}\n:::`, undefined, code)).toEqual([])
    forEachClaim((extensions, claim) => { expect(findings(`::: a\n${line}\n:::`, extensions, code), claim).toEqual([]) })
    // The comment is gone from the tree, the text it stands behind is not.
    const definition: ExtensionDefinition = { ...extension('a', 'core'), transform: (claim) => {
      if (claim.form !== 'div') return null
      const children = claim.body.map((block) => block.type === 'paragraph'
        ? { ...block, children: block.children.filter((node) => node.type !== 'comment') } : block)
      return { type: 'block_extension', name: 'acme.a', version: '1', children, fallback: [] }
    } }
    expect(findings(`::: a\n${line.slice(0, 3)}\n:::`, [definition], code)).toHaveLength(1)
    expect(findings(`::: a\n${line}\n:::`, [definition], code)).toEqual([])
  })

  it('adds no finding of its own for a comment that stays, is repeated or is dropped', () => {
    const source = '::: a\n%% carve-lint-disable-next-line hard-tab\nx\n:::'
    const expected = lint(source)
    forEachClaim((extensions, claim) => { expect(lint(source, { extensions }), claim).toEqual(expected) })
  })
})

describe('the facts of the authored source', () => {
  it('hold plain values, so no node or line record outlives the parse', () => {
    const source = `:::: a\n%% carve-lint-disable-next-line ${CODE}\n\n::: b\nx\n::::\n::::`
    let facts: AuthoredFacts | undefined
    parseWithLayoutForLint(source, { extensions: [extension('a', 'nothing')] }, false, true, true,
      (document, layout) => { facts = authoredFacts(source, document, layout) })
    expect([...facts!.colonRuns.keys()]).toEqual([6])
    const pending: unknown[] = [facts]
    const prototypes: unknown[] = [Object.prototype, Array.prototype, Map.prototype, Set.prototype]
    const seen = new Set<unknown>()
    for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
      if (typeof value !== 'object' || value === null || seen.has(value)) continue
      seen.add(value)
      expect(prototypes.includes(Object.getPrototypeOf(value))).toBe(true)
      expect(value).not.toHaveProperty('type')
      pending.push(...(value instanceof Map || value instanceof Set ? value.values() : Object.values(value)))
    }
    // The containers of the wrong closer, the closers, and the rows of the controls: nothing grows with the text.
    expect(JSON.stringify(facts, (_key, value: unknown) =>
      value instanceof Map || value instanceof Set ? [...value] : value).length).toBeLessThan(400)
  })

  it('hold two containers of a run at most, however deep it stands', () => {
    const source = `${':::: b\n'.repeat(40)}:::\n:::\n${'::::\n'.repeat(40)}`
    let facts: AuthoredFacts | undefined
    parseWithLayoutForLint(source, { extensions: [extension('b', 'nothing')] }, false, true, true, (document, layout) => {
      facts = authoredFacts(source, document, layout)
    })
    const runs = [...facts!.colonRuns.values()]
    expect(runs.length).toBeGreaterThan(0)
    expect(Math.max(...runs.map((run) => run.open.length))).toBe(2)
  })

  it('are read once, in a lint parse with a claimable node only', () => {
    const read: [DocumentNode, SourceLayout][] = []
    const reader = (document: DocumentNode, layout: SourceLayout): void => { read.push([document, layout]) }
    const parse = (source: string, extensions: ExtensionDefinition[]): void => {
      parseWithLayoutForLint(source, { extensions }, false, true, true, reader)
    }
    parse('::: a\nx\n:::', [])
    parse('::: b\nx\n:::', [extension('a', 'core')])
    expect(read).toHaveLength(0)
    // Every claim is spelled and read back, and none of these parses is a lint parse.
    parse(':::: a\n::: a\nx\n:::\n::::\n\n::: a\ny\n:::', [extension('a', 'core')])
    expect(read).toHaveLength(1)
    const result = parseWithLayout('::: a\nx\n:::', { extensions: [extension('a', 'core')] })
    expect(Object.keys(result).sort()).toEqual(['diagnostics', 'layout', 'suppressedDiagnostics', 'tree'])
  })
})
