// The anchors of the headings of an exported document (carve#7143, carve#8788).
import { captionOf, type HeadingNode, type Node, type NodeHandlers } from '../ast.ts'
import { eachNode, type Exporter, plainInlineText } from './common.ts'
import { listTableCaption, listTableRows } from './list-table.ts'
import { collectNoteLabels } from './note-labels.ts'
import { gfmAnchor, GfmAnchorNumbers } from '../gfm-anchors.ts'

const SLUG_CONTAINERS: ReadonlySet<string> = new Set([
  'section', 'include', 'block_quote', 'div', 'admonition', 'directive', 'list', 'list_item', 'figure_group',
  'definition_list', 'definition_description', 'table', 'table_head', 'table_body', 'table_foot',
  'table_row', 'table_cell',
])

/** The text GFM slugs: `<br>`, an emoji shortcode and a footnote add none, a no-break space is dropped, as 0.1 slugged them. */
const GFM_HEADING_TEXT: NodeHandlers<string, Exporter> = {
  hard_break: () => '', non_breaking_space: () => '\u00a0', symbol: () => '', footnote_ref: () => '', inline_footnote: () => '',
}

function gfmSlug(x: Exporter, heading: HeadingNode, cache: Map<string, string>): string {
  const text = heading.children.length === 1 && heading.children[0]?.type === 'text'
    ? heading.children[0].value : plainInlineText(x, heading.children, GFM_HEADING_TEXT)
  const known = cache.get(text)
  if (known !== undefined) return known
  const slug = gfmAnchor(text.replace(/^[ \t\n]+|[ \t\n]+$/gu, ''))
  cache.set(text, slug)
  return slug
}

interface SlugHeadings {
  /** Every heading in source order. */
  source: HeadingNode[]
  body: HeadingNode[]
  /** The headings of each note that the document uses. */
  noted: Map<Node, HeadingNode[]>
}

/** Where the export writes the headings of some blocks. */
interface Place {
  /** Undefined where the headings get no anchor: a cell and a caption are one line each. */
  written: HeadingNode[] | undefined
  /** Whether a reference resolves to the headings: it does in the fallback of an extension, not in its children. */
  resolves: boolean
}

/** The blocks below a node that the export writes, and their place inside `place`. */
function slugBlocks(node: Node, place: Place): { blocks: readonly Node[], inner: Place } | undefined {
  if (node.type === 'block_extension') {
    const rows = listTableRows(node)
    const resolves = place.resolves && node.fallback.length > 0
    if (rows !== undefined) return { blocks: rows.children, inner: { written: undefined, resolves } }
    return { blocks: node.fallback.length > 0 ? node.fallback : node.children, inner: { ...place, resolves } }
  }
  if (!SLUG_CONTAINERS.has(node.type) || !('children' in node) || !Array.isArray(node.children)) return undefined
  const isTable = node.type === 'table' || (node.type === 'div' && listTableRows(node) !== undefined)
  return { blocks: node.children as Node[], inner: isTable ? { ...place, written: undefined } : place }
}

/** The headings whose containing block contributes to the rendered Markdown document; `captions` takes the captions of list tables. */
function slugHeadings(x: Exporter, used: ReadonlySet<Node | null>, captions: (readonly Node[])[]): SlugHeadings {
  const found: SlugHeadings = { source: [], body: [], noted: new Map() }
  // A stack: a chain of includes is deeper than the call stack (C2-A-171).
  const pending: { node: Node, place: Place }[] = []
  const visit = (children: readonly Node[], place: Place): void => {
    for (const node of [...children].reverse()) pending.push({ node, place })
  }
  const visitOne = (node: Node, place: Place): void => {
    if (node.type === 'heading') {
      if (place.resolves) found.source.push(node)
      place.written?.push(node)
      return
    }
    if (node.type === 'footnote') {
      if (!used.has(node)) return
      const written: HeadingNode[] = []
      found.noted.set(node, written)
      visit(node.children, { written, resolves: true })
      return
    }
    if (node.type === 'block_extension') captions.push(listTableCaption(node))
    else if (node.type === 'div' && node.title !== undefined && listTableRows(node) !== undefined) captions.push(node.title)
    // An expanded include writes the caption of its content.
    const caption = node.type === 'include' && node.children !== undefined ? undefined : captionOf(node)
    // The caption stands behind the content, so it is stacked first.
    if (caption !== undefined) visit(caption.children, { ...place, written: undefined })
    const content = slugBlocks(node, place)
    if (content !== undefined) visit(content.blocks, content.inner)
  }
  visit(x.document.children, { written: found.body, resolves: true })
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) visitOne(next.node, next.place)
  return found
}

function holdsNote(inline: Node): boolean {
  let found = false
  eachNode(inline, (node) => { found ||= node.type === 'footnote_ref' })
  return found
}

/** The anchor of each heading in written order. */
function headingAnchors(x: Exporter, written: readonly HeadingNode[]): Map<HeadingNode, string> {
  const anchors = new Map<HeadingNode, string>()
  const numbers = new GfmAnchorNumbers()
  const cache = new Map<string, string>()
  for (const heading of written) {
    const anchor = numbers.next(gfmSlug(x, heading, cache))
    if (!anchors.has(heading)) anchors.set(heading, anchor)
  }
  return anchors
}

/**
 * The GFM slug of each heading with an id, with GFM's numbering of repeats in the order of a GFM page: the notes stand
 * behind the body, by their first reference (C2-H-087). An id used twice belongs to the first heading of the source (C2-H-024).
 */
export function headingSlugs(x: Exporter): Map<string, string> {
  let used: ReadonlySet<Node | null> = x.notes?.referenced ?? new Set(x.resolution.notes.map(({ definition }) => definition))
  const captions: (readonly Node[])[] = []
  let headings = slugHeadings(x, used, captions)
  // Resolution and the labels read the caption of a list table before its rows or not at all, and Markdown writes it behind them.
  if (captions.some((caption) => caption.some(holdsNote))) {
    used = collectNoteLabels(x, true).referenced
    headings = slugHeadings(x, used, [])
  }
  const { source, body, noted } = headings
  const inNotes = [...used].flatMap((note) => (note === null ? undefined : noted.get(note)) ?? [])
  const anchors = headingAnchors(x, [...body, ...inNotes])
  const slugs = new Map<string, string>()
  const claimed = new Set<string>()
  for (const heading of source) {
    const id = heading.attrs?.id ?? heading.generatedId
    if (id === undefined || claimed.has(id)) continue
    claimed.add(id)
    const anchor = anchors.get(heading)
    if (anchor !== undefined) slugs.set(id, anchor)
  }
  return slugs
}
