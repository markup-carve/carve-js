// C2-W-117: a soft break at the start or the end of a block, or behind another line break, has no source: it is the line end
// of the block or a blank line. The comparison with the parse can stop in front of it, so it is reported by its place.
import { type DocumentNode, isBreak, type Node, nodeAt } from './ast.ts'
import { type Diagnostic, type Frame, placeOf, walkPlaces } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { isEmptyLeaf } from './write-leaf-end.ts'

const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'definition_term'])
/** The nodes whose content is written also where they are lost. */
const KEEPS_CONTENT: ReadonlySet<Node['type']> = new Set(['document', 'section', 'caption'])

/** Which breaks at the edges of a leaf no source gives back. */
interface Edges {
  readonly start: boolean
  readonly end: boolean
}

/** The indexes of the soft breaks of `nodes` that have no source. */
function unwritableBreaks(nodes: readonly Node[], edges: Edges): number[] {
  const found: number[] = []
  // The line that a break ends is empty where nothing but an empty text stands on it.
  let isEmptyLine = edges.start
  let content = 0
  nodes.forEach((node, at) => {
    if (node.type === 'text' && node.value === '') return
    if (node.type === 'soft_break') {
      if (isEmptyLine) found.push(at)
    } else content = at
    isEmptyLine = isBreak(node)
  })
  if (!edges.end) return found
  const isKnown = new Set(found)
  for (let at = content + 1; at < nodes.length; at++) if (nodes[at]?.type === 'soft_break' && !isKnown.has(at)) found.push(at)
  return found
}

/** The edges of the leaf at `frame`: the blocks of a caption are written as one text, whose lines a break between them can still end. */
function edgesOf({ node, above }: Frame, isLost: (node: Node) => boolean): Edges {
  if (above?.node.type !== 'caption') return { start: true, end: true }
  const { children } = above.node
  const isEmpty = (block: Node): boolean => !('children' in block) || isEmptyLeaf(block.children)
  return { start: !isLost(above.node), end: children.slice(children.indexOf(node as typeof children[number]) + 1).every(isEmpty) }
}

/** The paths of the soft breaks of `document` that no source gives back and that `diagnostics` does not name. */
export function unreportedBreaks(document: DocumentNode, diagnostics: readonly Diagnostic[]): Map<string, null> {
  const reported = new Set<string>()
  const lost = new Set<Node>()
  for (const { code, path } of diagnostics) {
    if (path === undefined) continue
    reported.add(path)
    const node = code === 'structure-unspellable' ? path === '' ? document : nodeAt(document, path) : null
    if (node !== null) lost.add(node)
  }
  const isLost = (node: Node): boolean => lost.has(node)
  const found = new Map<string, null>()
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    // The mark is set where nothing below is written.
    frame.mark = above !== null && (above.mark || !writesSlotOf(above.node, step.split('/', 1)[0] ?? step))
    if (frame.mark) return
    if (isLost(node) && !KEEPS_CONTENT.has(node.type)) {
      frame.mark = true
      return
    }
    if (!LEAVES.has(node.type) || !('children' in node) || !Array.isArray(node.children)) return
    const children: readonly Node[] = node.children
    if (!children.some(({ type }) => type === 'soft_break') || isEmptyLeaf(children)) return
    const { pointer } = placeOf(frame, ordinal)
    for (const at of unwritableBreaks(children, edgesOf(frame, isLost))) {
      const path = `${pointer}/children/${at}`
      if (!reported.has(path)) found.set(path, null)
    }
  })
  return found
}
