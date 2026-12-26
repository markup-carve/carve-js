// renderDiff: a changed node whose text the ordinary render writes in another form: that of a link without anchors and
// with its note marks behind it, that of a node outside the profile as plain text.
import { type Inline, type LinkNode, type Node } from './ast.ts'
import { admitsInline, writesInlineText } from './profile.ts'
import { type PlacedTree } from './render-diff-place.ts'
import { SNIPPET_MARKS } from './snippet-marks.ts'

type MarkKind = 'old' | 'new' | 'same'

/** C2-H-088: the note marks of a changed link in source order, written behind its `</a>`. */
export class LinkNoteMarks {
  private readonly parts: { kind: MarkKind, html: string }[] = []

  add(kind: MarkKind, html: string): void {
    if (html !== '') this.parts.push({ kind, html })
  }

  /** C2-H-221: between two retained marks, one run of deletions, then one of insertions. */
  html(mark: (kind: 'old' | 'new', html: string) => string): string {
    let out = ''
    let removed = ''
    let added = ''
    for (const { kind, html } of [...this.parts, { kind: 'same', html: '' } as const]) {
      if (kind === 'old') removed += html
      else if (kind === 'new') added += html
      else {
        out += mark('old', removed) + mark('new', added) + html
        removed = ''
        added = ''
      }
    }
    return out
  }
}

/** The link a fragment stands in, and the marks its text collects. */
export interface LinkPlace {
  node: LinkNode
  notes: LinkNoteMarks
}

/** `plain` is the node around a fragment that the profile writes as plain text (C2-H-165). */
export type InlineTree = PlacedTree & { link?: LinkPlace, plain?: Inline }

/** Whether `node` writes no element: every node inside one outside the profile is text as well. */
export function writesPlainText(document: InlineTree, node: Inline): boolean {
  if (document.plain !== undefined) return true
  // C2-H-081: link text unwraps a link, whatever its destination.
  if (node.type === 'link' && document.link !== undefined) return !admitsInline(document.settings, node.type)
  return writesInlineText(document.settings, node)
}

/** `node` inside the nodes around it that decide its form. Text has one form, so it needs none. */
export function carried(document: InlineTree, node: Inline): Node {
  if (node.type === 'text') return node
  const inner = document.plain === undefined ? node : { ...document.plain, children: [node] } as Inline
  return document.link === undefined ? inner : linkCarrier(document.link, inner)
}

export interface InlineHtml {
  html: string
  /** The note marks the ordinary render moves behind the link. */
  notes: string
}

/** An anchor that holds `node` alone, for the render to write it as link text. */
function linkCarrier(place: LinkPlace, node: Inline): Node {
  const carrier: LinkNode = { type: 'link', href: '#', children: [node] }
  const mark = SNIPPET_MARKS.get(place.node)
  if (mark !== undefined) SNIPPET_MARKS.set(carrier, mark)
  return carrier
}

export function carriedHtml(html: string): InlineHtml {
  const end = linkEnd(html)
  return { html: html.slice(html.indexOf('>') + 1, end - '</a>'.length), notes: html.slice(end) }
}

/** The end of the link's own element: the note marks behind it each end in `</sup></a>`. */
function linkEnd(html: string): number {
  let end = html.length
  while (html.endsWith('</sup></a>', end)) {
    const start = html.lastIndexOf('<a ', end - 1)
    if (start <= 0 || !html.slice(start, end).includes(' role="doc-noteref"')) break
    end = start
  }
  return end
}
