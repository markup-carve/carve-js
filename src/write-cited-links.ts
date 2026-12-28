// C2-W-117: the writer copies the source of a citation, and its brackets can take in the label of a link beside it. A
// backslash in front of that source keeps the link.
import { buildSource } from './ast-blocks.ts'
import { type DocumentNode, forEachSlot, isQualifiedExtension, type Node, nodeAt, SOURCE_ORDER } from './ast.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { omittedPair } from './write-pairs.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, ESCAPE_MARK } from './write-tables.ts'

const BRACKETED: ReadonlySet<string> = new Set(['link', 'span', 'inline_footnote'])

/** Whether `node` writes its content alone, so what stands beside it stands beside that content. */
function isBare(node: Node): boolean {
  if (node.type === 'text') return node.value === ''
  return node.type === 'small_caps' || omittedPair(node) ||
    (node.type === 'inline_extension' && isQualifiedExtension(node) && node.source === undefined)
}

/** A text that is written as it is and can stand in a label or a target of a copied source, or close it. */
const PLAIN = /^[\p{L}\p{N} .,:;/)\]-]+$/u

/** A part of a run: a citation, or a plain text without a path. */
interface Part {
  path: string | undefined
  source: string
}

/** How many citations of a run are tried, so that the cost stays linear in it. */
const TRIES = 8
const PROBE = 'probe'
/** Stands in front of a run, so that no block opens there. */
const IN_LINE = '\uE000'

/** The last citation of `run` whose escaped bracket frees a link behind the run. The parser decides what is a bracket. */
function openerOf(run: readonly Part[]): Part | undefined {
  if (run.at(-1)?.source.endsWith(BRACKET_CLOSE) !== true) return undefined
  const openers = [...run.keys()].filter((at) => run[at]?.path !== undefined && run[at].source.startsWith(BRACKET_OPEN))
  for (const opener of openers.slice(-TRIES).reverse()) {
    const source = run.map((part, at) => (at === opener ? ESCAPE_MARK : '') + part.source).join('')
    const [block] = buildSource(`${IN_LINE}${source}[${PROBE}](${PROBE})`, false).document.children
    const last = block?.type === 'paragraph' ? block.children.at(-1) : undefined
    if (last?.type === 'link' && last.href === PROBE) return run[opener]
  }
  return undefined
}

/** What makes a link, a reference or a span of the brackets in front of it. */
const TAIL = /^[[({]/u

/** Whether `node` writes its content in brackets. An escaped opener in it would leave its own bracket to the closer of that one. */
function isBracketed(node: Node): boolean {
  return BRACKETED.has(node.type) || (node.type === 'inline_extension' && !isQualifiedExtension(node))
}

function isShortcut(node: Node): boolean {
  return (node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut'
}

/** The paths of the citations whose source can take in one of the links at `lost`, or be taken in by it. */
function takingPaths(document: DocumentNode, lost: ReadonlySet<string>): Set<string> {
  const taking = new Set<string>()
  let run: Part[] = []
  /** Whether a lost shortcut stands right in front. */
  let isBehind = false
  /** How many nodes in brackets stand around the walk. */
  let depth = 0
  const add = (citation: Part | undefined): void => {
    if (depth === 0 && citation?.path !== undefined) taking.add(citation.path)
  }
  const leave = (behind = false): void => {
    run = []
    isBehind = behind
  }
  const enter = (node: Node, path: string): void => {
    if (node.type === 'citation_group') {
      run.push({ path, source: node.raw })
      if (isBehind && TAIL.test(node.raw)) add(run.at(-1))
      isBehind = false
      return
    }
    if (node.type === 'text' && run.length > 0 && PLAIN.test(node.value)) {
      run.push({ path: undefined, source: node.value })
      return
    }
    const bare = isBare(node)
    if (node.type === 'link' && lost.has(path)) add(openerOf(run))
    if (!bare) leave()
    const brackets = isBracketed(node) ? 1 : 0
    depth += brackets
    forEachSlot(node, (nodes, step, single) => {
      if (!writesSlotOf(node, step)) return
      nodes.forEach((child, at) => { enter(child, single ? `${path}/${step}` : `${path}/${step}/${at}`) })
    }, SOURCE_ORDER, document.extensions)
    depth -= brackets
    if (!bare) leave(isShortcut(node) && lost.has(path))
  }
  enter(document, '')
  return taking
}

/** A copy of `document` with a backslash in front of each citation that can take one of the links at `lost`, if any does. */
export function withEscapedCitations(document: DocumentNode, lost: ReadonlySet<string>): DocumentNode | undefined {
  const paths = takingPaths(document, lost)
  if (paths.size === 0) return undefined
  const copy = copySlotTree(document)
  for (const path of paths) {
    const node = nodeAt(copy, path)
    if (node?.type === 'citation_group') node.raw = ESCAPE_MARK + node.raw
  }
  return copy
}
