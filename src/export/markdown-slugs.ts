// The anchors of the headings of an exported document (carve#7143, carve#8788).
import { captionOf, type HeadingNode, type Node, type NodeHandlers } from '../ast.ts'
import { type Exporter, plainInlineText } from './common.ts'
import { listTableRows } from './list-table.ts'

const SLUG_CONTAINERS: ReadonlySet<string> = new Set([
  'section', 'include', 'block_quote', 'div', 'admonition', 'directive', 'list', 'list_item', 'figure_group',
  'definition_list', 'definition_description', 'table', 'table_body', 'table_row', 'table_cell',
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

/** The blocks below a node that the export writes, and whether they are the cells of a table. */
function slugBlocks(node: Node): { blocks: readonly Node[], isTable: boolean } | undefined {
  if (node.type === 'block_extension') {
    const rows = listTableRows(node)
    if (rows !== undefined) return { blocks: rows.children, isTable: true }
    return { blocks: node.fallback.length > 0 ? node.fallback : node.children, isTable: false }
  }
  if (!SLUG_CONTAINERS.has(node.type) || !('children' in node) || !Array.isArray(node.children)) return undefined
  return { blocks: node.children as Node[], isTable: node.type === 'table' || (node.type === 'div' && listTableRows(node) !== undefined) }
}

/** The headings whose containing block contributes to the rendered Markdown document. */
function slugHeadings(x: Exporter): SlugHeadings {
  const found: SlugHeadings = { source: [], body: [], noted: [] }
  const used = new Set<Node | null>(x.resolution.notes.map(({ definition }) => definition))
  // A cell and a caption are one line each: their headings keep their ids and get no anchor.
  const visit = (children: readonly Node[], place: HeadingNode[] | undefined): void => {
    for (const child of children) visitOne(child, place)
  }
  const visitOne = (node: Node, place: HeadingNode[] | undefined): void => {
    if (node.type === 'heading') {
      found.source.push(node)
      place?.push(node)
      return
    }
    if (node.type === 'footnote') {
      if (used.has(node)) visit(node.children, found.noted)
      return
    }
    const inner = slugBlocks(node)
    if (inner !== undefined) visit(inner.blocks, inner.isTable ? undefined : place)
    const caption = captionOf(node)
    if (caption !== undefined) visit(caption.children, undefined)
  }
  visit(x.document.children, found.body)
  return found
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
  const { source, body, noted } = slugHeadings(x)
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
