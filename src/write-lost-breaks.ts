// C2-W-117: a soft break at an edge of a block or behind another line break has no source: it is the line end of the
// block or a blank line. The comparison with the parse can stop in front of it, so it is reported by its place.
import { type DocumentNode, isBlockParent, isBreak, type Node, nodeAt } from './ast.ts'
import { type Diagnostic, type Frame, placeOf, walkPlaces } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { isEmptyLeaf } from './write-leaf-end.ts'

const LEAVES: ReadonlySet<Node['type']> = new Set(['paragraph', 'heading', 'definition_term'])
const LISTS: ReadonlySet<Node['type']> = new Set(['document', 'list', 'definition_list'])

/** Whether the leaves in `node` are written also where `node` is lost. */
const holdsLeaves = (node: Node): boolean => LISTS.has(node.type) || isBlockParent(node)

const isEmptyText = (node: Node): boolean => node.type === 'text' && node.value === ''

/** The soft breaks of a leaf that have no source, by their indexes. */
interface LostBreaks {
  /** The number of soft breaks and empty texts in front of the content. One report stands for all of them. */
  readonly lead: number
  /** Those behind another line break, and those at the end where the leaf ends its text there. */
  readonly behind: readonly number[]
}

function lostBreaks(nodes: readonly Node[], endsText: boolean): LostBreaks {
  const isContent = (node: Node): boolean => node.type !== 'soft_break' && !isEmptyText(node)
  const lead = nodes.findIndex(isContent)
  const end = nodes.findLastIndex(isContent)
  const behind: number[] = []
  let isEmptyLine = false
  for (let at = lead; at < nodes.length; at++) {
    const node = nodes[at]
    if (node === undefined || isEmptyText(node)) continue
    if (node.type === 'soft_break' && (isEmptyLine || (endsText && at > end))) behind.push(at)
    isEmptyLine = isBreak(node)
  }
  return { lead, behind }
}

/** The breaks of `nodes` in front of `lead`, where none of what stands there `isNamed`. */
function unnamedLead(nodes: readonly Node[], lead: number, isNamed: (at: number) => boolean): number[] {
  const front = nodes.slice(0, lead)
  return front.some((_, at) => isNamed(at)) ? [] : front.flatMap(({ type }, at) => type === 'soft_break' ? [at] : [])
}

/** The path of the node that `path` names, or a field of. A soft break has no slots. */
const nodePath = (path: string): string => path.replace(/\/(?:attrs|lang|dir|data|metadata)(?:\/.*)?$/u, '')

/** The paths of the soft breaks of `document` that no source gives back and that `diagnostics` does not name. */
export function unreportedBreaks(document: DocumentNode, diagnostics: readonly Diagnostic[]): Map<string, null> {
  const reported = new Set<string>()
  const lostNodes = new Set<Node>()
  for (const { code, path } of diagnostics) {
    if (path === undefined) continue
    reported.add(path).add(nodePath(path))
    const node = code === 'structure-unspellable' ? path === '' ? document : nodeAt(document, path) : null
    if (node !== null) lostNodes.add(node)
  }
  const isLost = (node: Node): boolean => lostNodes.has(node)
  const found = new Map<string, null>()
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    // The mark is set where nothing below is written.
    frame.mark = above !== null && (above.mark || !writesSlotOf(above.node, step.split('/', 1)[0] ?? step))
    if (frame.mark) return
    // A cell holds one line, so each break in it is compared as a space.
    if (node.type === 'table_cell' || (isLost(node) && !holdsLeaves(node))) {
      frame.mark = true
      return
    }
    if (!LEAVES.has(node.type) || !('children' in node) || !Array.isArray(node.children)) return
    const children: readonly Node[] = node.children
    if (!children.some(({ type }) => type === 'soft_break') || isEmptyLeaf(children)) return
    const { pointer } = placeOf(frame, ordinal)
    const isNamed = (at: number): boolean => reported.has(`${pointer}/children/${at}`)
    // The blocks of a caption are written as one text, and a break between two of them can end a line there. A lost caption,
    // heading or term reads back with its sign as text, so a break behind the sign is kept.
    const caption = above?.node.type === 'caption' ? above.node : null
    const { lead, behind } = lostBreaks(children, caption === null || caption.children.at(-1) === node)
    const lost = node.type !== 'paragraph' || (caption !== null && isLost(caption)) ? behind : [...unnamedLead(children, lead, isNamed), ...behind]
    for (const at of lost) if (!isNamed(at)) found.set(`${pointer}/children/${at}`, null)
  })
  return found
}
