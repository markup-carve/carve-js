// The probes of the repair (write-check.ts): a probe of a nested node is made once for each state it
// reads, so nested inline nodes that do not form cost the repair work linear in their size and depth,
// and every repair is bounded by the limit of C2-W-133.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type Inline } from '../src/ast-nodes.ts'
import { type DocumentNode, formatWithDiagnostics, parse, treesEqual, writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const root = join(import.meta.dirname, '..')

function spans(depth: number, inner: Inline[]): Inline[] {
  let nodes = inner
  for (let level = 0; level < depth; level++) nodes = [{ type: 'span', children: nodes }]
  return nodes
}

/** Three spans around `]` and, behind it, `depth` spans around the text of a brace, a quote and two backslashes. */
function nested(depth: number): DocumentNode {
  const inner = spans(depth, [{ type: 'text', value: "{'\\\\" }])
  return { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: spans(3, [{ type: 'text', value: ']' }, ...inner]) },
  ] }
}

/** The repair's bytes for `nested(depth)`, as the writer before the memo of the probes wrote them for depth 1 to 9. */
function nestedSource(depth: number): string {
  return `[[[\\]${'['.repeat(depth)}\\{\\'\\\\\\]{}${']{}'.repeat(depth - 1)}]{}]{}]{}\n`
}

describe('the probes of the repair', () => {
  it('C2-W-088: nested spans that do not form keep the bytes of the repair', () => {
    for (const depth of [1, 5, 9]) {
      const result = writeTreeWithStats(nested(depth), undefined, 'plan', false)
      expect(result.output.source).toBe(nestedSource(depth))
      expect(result.output.diagnostics.map((entry) => entry.code)).toEqual(['structure-unspellable'])
    }
  })

  it('C2-W-133: the repair of nested spans parses characters linear in the size of the group times its depth', () => {
    for (const depth of [9, 16, 32, 64]) {
      const result = writeTreeWithStats(nested(depth), undefined, 'plan', false)
      expect(result.output.source).toBe(nestedSource(depth))
      const [size, work] = result.stats.work[0]!
      // Without the memo, each level of spans tripled the probes: depth 9 took 3 s, depth 16 did not finish.
      expect(work, `depth ${depth}`).toBeLessThan(8 * depth * size)
    }
  })

  it('C2-W-088: a probe that takes many escapes of one text node in a round adds them in one sort (#5262)', () => {
    const source = `${'^*[*[[*'.repeat(400)}^*[*x](u)${'^]]](u)'.repeat(400)}\n`
    const sort = Array.prototype.sort
    let sorted = 0
    Array.prototype.sort = function (this: unknown[], order?: (a: unknown, b: unknown) => number) {
      sorted += this.length
      return sort.call(this, order) as unknown[]
    } as typeof sort
    try {
      expect(formatWithDiagnostics(source).diagnostics).toEqual([])
    } finally {
      Array.prototype.sort = sort
    }
    // One copy and sort of the node's list per escape sorted 54,735,957 elements here; one per round sorts 93,900.
    expect(sorted).toBeLessThan(100 * source.length)
  })

  it('C2-W-125: the lone-bracket scan of nested links keeps the brackets of a nested link as one count (#5262)', () => {
    const source = `${'^*[*[[*'.repeat(400)}^*[*x](u)${'^]]](u)'.repeat(400)}\n`
    const push = Array.prototype.push
    let pushed = 0
    Array.prototype.push = function (this: unknown[], ...items: unknown[]) {
      pushed++
      return push.apply(this, items)
    }
    try {
      expect(formatWithDiagnostics(source).diagnostics).toEqual([])
    } finally {
      Array.prototype.push = push
    }
    // One stack entry per bracket of every nested link made 33,607,254 pushes here; runs of them make 4,237,059.
    expect(pushed).toBeLessThan(1500 * source.length)
  })

  it('C2-W-088, C2-W-133: the bounded fallback writes the supplied tree of proptest case 4e78df2a673d1efc', () => {
    const fixtures = join(root, 'test/fixtures/writer-slow')
    const tree = JSON.parse(readFileSync(join(fixtures, '4e78df2a673d1efc.json'), 'utf8')) as DocumentNode
    const started = performance.now()
    const written = writeWithDiagnostics(tree)
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(written.diagnostics.map((entry) => entry.code)).toEqual([])
    // Source cannot spell the import data of the tree.
    const { type, astVersion, children } = tree
    expect(treesEqual(parse(written.source), { type, astVersion, children })).toBe(true)
    expect(formatWithDiagnostics(written.source).source).toBe(written.source)
  })
})
