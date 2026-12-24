import { walkLists, type Node } from '../../src/ast.ts'
import { braceBlock } from '../../src/write-attributes.ts'

/**
 * carve-js#5935, carve#8604: code glued to math or raw HTML joins its run, so the import keeps 0.1's braced comment between
 * them, in every slot that holds inline content.
 */
export function separateMathFromCode(nodes: readonly Node[], hasCode: boolean): void {
  if (!hasCode) return
  for (const node of nodes) {
    walkLists(node, (list, at) => {
      if (at === 0) separateRuns(list)
      return true
    }, [], true)
  }
}

/** Two code spans stay together, as C2-W-112 rules; written attributes already part two runs. */
function runsJoin(before: Node | undefined, node: Node): boolean {
  if (before === undefined || before.type !== 'code' && before.type !== 'math') return false
  if (node.type !== 'raw_inline' && (node.type !== 'code' || before.type !== 'math')) return false
  return braceBlock(before) === ''
}

/** Works in place, before the walk goes past the first node of the list. */
function separateRuns(list: Node[]): void {
  const first = list.findIndex((node, at) => runsJoin(list[at - 1], node))
  if (first < 0) return
  let before = list[first - 1]
  for (const node of list.splice(first)) {
    if (runsJoin(before, node)) list.push({ type: 'comment', form: 'braced', value: '' })
    list.push(node)
    before = node
  }
}
