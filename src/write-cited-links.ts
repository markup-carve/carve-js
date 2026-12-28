// C2-W-117: the writer copies the source of a citation, and its brackets can take in the label of a link beside it. A
// backslash in front of that source keeps the link.
import { buildSource } from './ast-blocks.ts'
import { pushAll } from './arrays.ts'
import { type DocumentNode, forEachSlot, isQualifiedExtension, type Node, nodeAt, SOURCE_ORDER } from './ast.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { linkKeysOf } from './write-live-constructs.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { BRACKET_CLOSE, BRACKET_OPEN, ESCAPE_MARK } from './write-tables.ts'

const BRACKETED: ReadonlySet<string> = new Set(['link', 'span', 'inline_footnote'])

/** Whether `node` writes its content alone, so what stands beside it stands beside that content. */
function isBare(node: Node): boolean {
  if (node.type === 'text') return node.value === ''
  return node.type === 'small_caps' || (node.type === 'inline_extension' && isQualifiedExtension(node) && node.source === undefined)
}

/** Stands in front of a copied source, which is read as inline content: no block opens behind it. */
const IN_LINE = '\uE000'

/** A text that can close a target or a label of the copied source in front of it. */
const CLOSERS = /^[)\]]+$/u

/**
 * What the sources that a write copies for the citations of a tree read as. Those with nothing or only closing brackets
 * between them read as one.
 */
export class CopiedCitations {
  /** The tree, or a copy of it in which no citation stands twice. */
  readonly document: DocumentNode
  /** The source of each run of citations, by its first one. */
  private readonly sources = new Map<Node, string>()
  private readonly known = new Map<string, DocumentNode>()
  private readonly keys: ReadonlySet<string>

  constructor(document: DocumentNode) {
    this.document = holdsCitation(document) ? copySlotTree(document) : document
    this.keys = linkKeysOf(document)
    if (this.document !== document) this.collect()
  }

  private collect(): void {
    let first: Node | undefined
    let source: string[] = []
    /** The closing brackets behind the last citation. */
    let closers = ''
    const end = (): void => {
      if (first !== undefined) this.sources.set(first, source.join(''))
      first = undefined
      source = []
      closers = ''
    }
    const enter = (node: Node): void => {
      if (node.type === 'citation_group') {
        first ??= node
        source.push(closers, node.raw)
        closers = ''
        return
      }
      if (node.type === 'text' && first !== undefined && CLOSERS.test(node.value)) {
        closers += node.value
        return
      }
      const bare = isBare(node)
      if (!bare) end()
      forEachSlot(node, (nodes, step) => { if (writesSlotOf(node, step)) nodes.forEach(enter) }, SOURCE_ORDER, this.document.extensions)
      if (!bare) end()
    }
    enter(this.document)
  }

  /** The parse of the run of citations that starts at `node`, or undefined inside of one. */
  read(node: Node): DocumentNode | undefined {
    const source = this.sources.get(node)
    if (source === undefined) return undefined
    const known = this.known.get(source) ??
      withoutMark(buildSource(IN_LINE + source, false, null, null, false, this.keys, null, false).document)
    this.known.set(source, known)
    return known
  }
}

function holdsCitation(document: DocumentNode): boolean {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'citation_group') return true
    forEachSlot(node, (nodes) => { pushAll(pending, nodes) }, SOURCE_ORDER, document.extensions)
  }
  return false
}

function withoutMark(document: DocumentNode): DocumentNode {
  const [block] = document.children
  const first = block?.type === 'paragraph' ? block.children[0] : undefined
  if (first?.type === 'text' && first.value.startsWith(IN_LINE)) first.value = first.value.slice(IN_LINE.length)
  return document
}

interface Citation {
  path: string
  raw: string
}

/** The place in `raw` of the bracket that is open at its end after `depth` closing ones behind it, or how many are left. */
function openerIn(raw: string, depth: number): { at: number, depth: number } {
  let left = depth
  for (let at = raw.length - 1; at >= 0; at--) {
    const mark = raw[at]
    if (mark !== BRACKET_OPEN && mark !== BRACKET_CLOSE) continue
    let slashes = 0
    while (raw[at - 1 - slashes] === ESCAPE_MARK) slashes++
    at -= slashes
    if (slashes % 2 === 1) continue
    left += mark === BRACKET_CLOSE ? 1 : -1
    if (left === 0) return { at: at + slashes, depth: 0 }
  }
  return { at: -1, depth: left }
}

/** The citation of `run` that starts with the opening bracket of the pair that ends the run. */
function openerOf(run: readonly Citation[]): Citation | undefined {
  if (run.at(-1)?.raw.endsWith(BRACKET_CLOSE) !== true) return undefined
  let depth = 0
  for (const citation of [...run].reverse()) {
    const opener = openerIn(citation.raw, depth)
    if (opener.at >= 0) return opener.at === 0 ? citation : undefined
    // An escaped bracket at the end is no pair.
    if (opener.depth === 0) return undefined
    depth = opener.depth
  }
  return undefined
}

/** What makes a link, a reference or a span of the brackets in front of it. */
const TAIL = /^[[({]/u

/** Whether `node` writes its content in brackets. An escaped opener in it would leave its own bracket to the closer of that one. */
function isBracketed(node: Node): boolean {
  return BRACKETED.has(node.type) || (node.type === 'inline_extension' && !isQualifiedExtension(node))
}

/** The paths of the citations whose source can take in one of the links at `lost`, or be taken in by it. */
function takingPaths(document: DocumentNode, lost: ReadonlySet<string>): Set<string> {
  const taking = new Set<string>()
  let run: Citation[] = []
  /** Whether a lost shortcut stands right in front. */
  let isBehind = false
  /** How many nodes in brackets stand around the walk. */
  let depth = 0
  const add = (citation: Citation | undefined): void => {
    if (depth === 0 && citation !== undefined) taking.add(citation.path)
  }
  const enter = (node: Node, path: string): void => {
    if (node.type === 'citation_group') {
      run.push({ path, raw: node.raw })
      if (isBehind && TAIL.test(node.raw)) add(run.at(-1))
      isBehind = false
      return
    }
    const bare = isBare(node)
    if (!bare) {
      if (node.type === 'link' && lost.has(path)) add(openerOf(run))
      run = []
      isBehind = false
    }
    if (isBracketed(node)) depth++
    forEachSlot(node, (nodes, step, single) => {
      if (!writesSlotOf(node, step)) return
      nodes.forEach((child, at) => { enter(child, single ? `${path}/${step}` : `${path}/${step}/${at}`) })
    }, SOURCE_ORDER, document.extensions)
    if (isBracketed(node)) depth--
    if (bare) return
    run = []
    isBehind = (node.type === 'link' || node.type === 'image') && node.refForm === 'shortcut' && lost.has(path)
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
