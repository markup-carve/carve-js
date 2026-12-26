// The anchors of the headings of an exported document (carve#7143, carve#8788).
import { type BlockExtensionNode, captionOf, type HeadingNode, type Node, type NodeHandlers } from '../ast.ts'
import { eachNode, type Exporter, footnoteDefinitions, plainInlineText } from './common.ts'
import { listTableCaption, listTableRows } from './list-table.ts'

const SLUG_CONTAINERS: ReadonlySet<string> = new Set([
  'section', 'include', 'block_quote', 'div', 'admonition', 'directive', 'list', 'list_item', 'figure_group',
  'definition_list', 'definition_description', 'table', 'table_head', 'table_body', 'table_foot',
  'table_row', 'table_cell',
])

/** The text GFM slugs: `<br>`, an emoji shortcode and a footnote add none, a no-break space is dropped, as 0.1 slugged them. */
const GFM_HEADING_TEXT: NodeHandlers<string, Exporter> = {
  hard_break: () => '', non_breaking_space: () => '\u00a0', symbol: () => '', footnote_ref: () => '', inline_footnote: () => '',
}

/** GFM's slug of the text of a heading: lower case, punctuation dropped, spaces as hyphens. */
function gfmSlug(x: Exporter, heading: HeadingNode, cache: Map<string, string>): string {
  const text = heading.children.length === 1 && heading.children[0]?.type === 'text'
    ? heading.children[0].value : plainInlineText(x, heading.children, GFM_HEADING_TEXT)
  const known = cache.get(text)
  if (known !== undefined) return known
  const slug = text.normalize('NFC').replace(/^[ \t\n]+|[ \t\n]+$/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /gu, '-')
  cache.set(text, slug)
  return slug
}

interface SlugHeadings {
  /** Every heading in source order. */
  source: HeadingNode[]
  body: HeadingNode[]
  noted: HeadingNode[]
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

/** The headings whose containing block contributes to the rendered Markdown document; `captions` takes the list tables with a caption. */
function slugHeadings(x: Exporter, used: ReadonlySet<Node | null>, captions: BlockExtensionNode[]): SlugHeadings {
  const found: SlugHeadings = { source: [], body: [], noted: [] }
  const visit = (children: readonly Node[], place: Place): void => {
    for (const child of children) visitOne(child, place)
  }
  const visitOne = (node: Node, place: Place): void => {
    if (node.type === 'heading') {
      if (place.resolves) found.source.push(node)
      place.written?.push(node)
      return
    }
    if (node.type === 'footnote') {
      if (used.has(node)) visit(node.children, { written: found.noted, resolves: true })
      return
    }
    if (node.type === 'block_extension' && listTableCaption(node).length > 0) captions.push(node)
    const content = slugBlocks(node, place)
    if (content !== undefined) visit(content.blocks, content.inner)
    // An expanded include writes the caption of its content.
    const caption = node.type === 'include' && node.children !== undefined ? undefined : captionOf(node)
    if (caption !== undefined) visit(caption.children, { ...place, written: undefined })
  }
  visit(x.document.children, { written: found.body, resolves: true })
  return found
}

/** Adds the notes that the captions of list tables use to `used`: resolution reads the fallback, which has no caption. */
function addCaptionNotes(x: Exporter, captions: readonly BlockExtensionNode[], used: Set<Node | null>): boolean {
  const definitions = new Map(footnoteDefinitions(x).map((note) => [note.key, note]))
  const before = used.size
  const pending: Node[] = captions.flatMap(listTableCaption)
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    eachNode(node, (inner) => {
      const note = inner.type === 'footnote_ref' ? definitions.get(inner.key) : undefined
      if (note === undefined || used.has(note)) return
      used.add(note)
      pending.push(note)
    })
  }
  return used.size > before
}

/** The anchor of each heading in written order. A repeat counts up until the anchor is free, as in 0.1 (carve#8794). */
function headingAnchors(x: Exporter, written: readonly HeadingNode[]): Map<HeadingNode, string> {
  const anchors = new Map<HeadingNode, string>()
  const taken = new Set<string>()
  const counts = new Map<string, number>()
  const cache = new Map<string, string>()
  for (const heading of written) {
    const base = gfmSlug(x, heading, cache)
    let anchor = base
    if (taken.has(base)) {
      let count = counts.get(base) ?? 0
      do anchor = `${base}-${++count}`
      while (taken.has(anchor))
      counts.set(base, count)
    }
    taken.add(anchor)
    if (!anchors.has(heading)) anchors.set(heading, anchor)
  }
  return anchors
}

/**
 * The GFM slug of each heading with an id, with GFM's numbering of repeats in written order: the notes stand behind the
 * body. An id used twice belongs to the first heading of the source (C2-H-024).
 */
export function headingSlugs(x: Exporter): Map<string, string> {
  const used = new Set<Node | null>(x.notes?.referenced ?? x.resolution.notes.map(({ definition }) => definition))
  const captions: BlockExtensionNode[] = []
  let headings = slugHeadings(x, used, captions)
  if (x.notes === undefined && captions.length > 0 && addCaptionNotes(x, captions, used)) headings = slugHeadings(x, used, [])
  const { source, body, noted } = headings
  const anchors = headingAnchors(x, [...body, ...noted])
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
