// A nest of claimed divs is written once: the source of an inner one is cut from the lines of the outer one.
import { describe, expect, it } from 'vitest'
import { buildSource } from '../src/ast-blocks.ts'
import { type Node, walkLists } from '../src/ast.ts'
import { applyExtensions } from '../src/extensions/claims.ts'
import { detailsExtension } from '../src/extensions/standard/details.ts'
import { spellClaimedNode } from '../src/write.ts'

/** The bodies of the claimed divs of `source` in document order, and how many times the writer ran. */
function claimed(source: string): { bodies: string[], writes: number } {
  let writes = 0
  const { document } = applyExtensions({ ...buildSource(source, true, null, null, true), source }, [detailsExtension],
    (...args) => { writes++; return spellClaimedNode(...args) })
  const bodies: string[] = []
  walkLists(document, (nodes: Node[], at) => {
    const node = nodes[at]
    if (node?.type === 'block_extension' && node.source !== undefined) bodies.push(node.source.body)
    return true
  })
  return { bodies, writes }
}

function nest(depth: number, wrap: (block: string) => string = (block) => block): string {
  let source = 'x'
  for (let level = 0; level < depth; level++) {
    const run = ':'.repeat(3 + level)
    source = wrap(`${run}details "t"\n${source}\n\npara\n${run}`)
  }
  return `${source}\n`
}

const prefixed = (first: string, rest: string) => (block: string): string =>
  block.split('\n').map((line, at) => at === 0 ? first + line : line === '' ? rest.trimEnd() : rest + line).join('\n')

describe('the source of nested claims', () => {
  it('is written once around a word that ends in a plus', () => {
    expect(claimed(nest(12).replace('x', 'C++')).writes).toBe(1)
  })

  it.each([
    ['directly', undefined],
    ['in list items', prefixed('- ', '  ')],
    ['in ordered items', prefixed('10. ', '    ')],
    ['in quotes', prefixed('> ', '> ')],
    ['in quotes in items', prefixed('- > ', '  > ')],
  ])('is written once %s', (_, wrap) => {
    const { bodies, writes } = claimed(nest(12, wrap))
    expect(writes).toBe(1)
    expect(bodies).toHaveLength(12)
    for (let level = 1; level <= 12; level++) {
      expect(bodies[12 - level]).toBe(claimed(nest(level, wrap)).bodies[0])
    }
  })

  it.each([
    // A hard break is a bare line end only inside the hard-break block.
    ['::::: details\n{.hardbreaks}\n:::: box\n::: details\na\\\nb\n:::\n::::\n:::::\n', 'a\\\nb\n'],
    // The block that needs the repair stands outside the inner div, whose text needs no escape.
    [':::::: details\n::::: details\n:::: note "t"\n\\:::x\n::::\n+ y\n::::::\n x\n', '::: note "t"\n\\:::x\n:::\n\n+ y\n'],
    // A comment that ends the item leaves the fences in it open.
    ['::::: details\n- ::: details\n  ```\n  x\n%% c\n:::::\n', '```\nx\n```\n'],
    // Inside the item the plus attaches nothing; at column 0 it does (C2-W-161).
    [':::: details\n- ::: details\n  - +\n  :::\n::::\n', '- \\+\n'],
    // The colon run belongs to the fence that the comment leaves open.
    ['::::: details\n- ::: details\n  ```\n  x\n  :::\n%% c\n:::::\n', '```\nx\n:::\n```\n'],
    // At the depth cap a list marker opens nothing.
    [`:::: details\n${'> '.repeat(198)}::: details\n${'> '.repeat(198)}- x\n${'> '.repeat(198)}:::\n::::\n`, '\\- x\n'],
  ])('is written alone where the div around it changes its spelling: %j', (source, body) => {
    const { bodies, writes } = claimed(source)
    expect(writes).toBeGreaterThan(1)
    expect(bodies[1]).toBe(body)
  })
})
