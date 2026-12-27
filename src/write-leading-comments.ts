// The source holds the comments at the head of a table in front of it, where they read back as blocks of their own. A
// comparison puts them back, so that they do not make the rest of the group look changed; the loss is reported apart.
import { childNodes, type DocumentNode, isBlockParent, type Node, type TableNode } from './ast.ts'
import { withContent } from './write-inline.ts'
import { isLostWhole, lose, loseToComments, type RepairWriter, type Writer } from './write-state.ts'

const leading = (table: TableNode): number => Math.max(0, table.children.findIndex(({ type }) => type !== 'comment'))

/** Whether the source holds the children of `node` as blocks. An extension can be written without them. */
const holdsBlocks = (node: Node): boolean => node.type === 'list' || node.type === 'definition_list' ||
  (isBlockParent(node) && node.type !== 'block_extension')

/** The tables of `group` that start with a comment. */
function commentedTables(group: readonly Node[]): TableNode[] {
  const found: TableNode[] = []
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'table' && leading(node) > 0) found.push(node)
    if (holdsBlocks(node)) for (const child of childNodes(node)) pending.push(child)
  }
  return found
}

function putBack(expected: readonly Node[], read: readonly Node[]): Node[] {
  const out: Node[] = []
  let at = 0
  for (const node of expected) {
    const count = node.type === 'table' ? leading(node) : 0
    const next = read[at + count]
    if (next === undefined) break
    if (next.type === 'table' && count > 0 && read.slice(at, at + count).every(({ type }) => type === 'comment')) {
      // Those of the tree, as a report names each of them with all that its line loses.
      out.push(withContent(next, [...childNodes(node).slice(0, count), ...next.children]))
      at += count + 1
      continue
    }
    const own = read[at++]
    if (own === undefined) break
    const isHost = own.type === node.type && holdsBlocks(own)
    out.push(isHost ? withContent(own, putBack(childNodes(node), childNodes(own))) : own)
  }
  return [...out, ...read.slice(at)]
}

/** `parsed`, the readback of `group`, with the comments in front of its tables where the tree holds them. */
export function withLeadingComments(group: readonly Node[], parsed: DocumentNode): DocumentNode {
  if (commentedTables(group).length === 0) return parsed
  const folded = withContent(parsed, putBack(group, parsed.children))
  return folded.type === 'document' ? folded : parsed
}

/** Reports each table of the written `group` whose first comments its source holds in front of it. */
export function loseLeadingComments(w: RepairWriter & Pick<Writer, 'delimitedTables'>, group: readonly Node[]): void {
  for (const table of commentedTables(group)) {
    if (w.delimitedTables.has(table) || isLostWhole(w, table)) continue
    const comments = table.children.slice(0, leading(table)).filter((node) => node.type === 'comment')
    // The report of a comment that also loses a blank names the comment.
    if (comments.some((comment) => w.lost.has(comment))) for (const comment of comments) lose(w, comment, null)
    else loseToComments(w, table, comments)
  }
}
