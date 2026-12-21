// The shared primitives of the block writers: output lines and tags, which blocks write (C2-H-019), paragraphs,
// headings, titles and captions, and the call back into the block dispatcher of html-blocks.ts.
import {
  type AdmonitionNode, type CaptionNode, DEFINITION_TYPES, type DirectiveNode, type DivNode, type HeadingNode, type IncludeNode,
  type Inline, isBreak, type Node, type ParagraphNode,
} from './ast.ts'
import {
  attributes, type BlockWriter, carriesAttributes, escapeAttribute, escapeText, isDenied, loss, prefixAttribute,
  type Pair, type Render, type TagParts,
} from './html-attributes.ts'
import { renderDestination, unresolvedFallback } from './resolve-extension.ts'
import { resumeContent } from './html-extension-output.ts'
import { inlineHtml, isEmptyDroppedLink, isSkippedBreak } from './html-inline.ts'
import { includeSource } from './include.ts'
import { includeMessage } from './expand.ts'
import { PROFILES } from './render-tables.ts'

const MAX_HEADING_ELEMENT = 6

const INVISIBLE = ['comment', 'frontmatter', ...DEFINITION_TYPES]

export const NO_CLASSES: readonly string[] = []

const CACHED_LEVELS = 64
// C2-H-005: a line break and two spaces per level, for the levels a document usually has.
const LINE_STARTS: readonly string[] = Array.from({ length: CACHED_LEVELS }, (_, level) => `\n${'  '.repeat(level)}`)

/** Adds one line to the output, indented by `level`. */
export function line(r: Render, level: number, text: string): void {
  if (r.directiveBody && !r.activeExtensions?.count) r.directiveBody.lines.push(r.out.length + 1)
  r.out += (level < CACHED_LEVELS ? LINE_STARTS[level]! : `\n${'  '.repeat(level)}`) + text
  r.count++
}

/** Adds one line as it stands, with no indent. */
export function rawLine(r: Render, text: string): void {
  r.out += `\n${text}`
  r.count++
}

const NO_PARTS: TagParts = {}

/** Escape a generated HTML attribute after the render-only identifier mapping. */
export function attr(r: Render, name: string, value: string): string {
  return escapeAttribute(r.settings.idPrefix === '' ? value : prefixAttribute(r.settings.idPrefix, name, value))
}

/** True for a node whose element takes nothing from it: no attribute, no language and no source line. */
export function isPlain(r: Render, node: Node): boolean {
  return !carriesAttributes(r, node) && !r.settings.sourceLines
}

export function tag(r: Render, node: Node | null, parts: TagParts = NO_PARTS): string {
  // Most blocks carry no attribute and add none.
  if (parts === NO_PARTS && !r.settings.sourceLines && (node === null || !carriesAttributes(r, node))) return ''
  return attributes(r, node, { ...parts, block: true })
}

/**
 * C2-H-019: one comment or more, and only breaks that stand between two of them or that a comment line takes
 * (C2-H-069); breaks alone are no comment.
 */
export function onlyComments(nodes: readonly Node[]): boolean {
  let first = -1
  let last = -1
  for (let at = 0; at < nodes.length; at++) {
    const child = nodes[at]!
    if (child.type === 'comment') {
      if (first < 0) first = at
      last = at
    } else if (child.type !== 'soft_break' && child.type !== 'hard_break') return false
  }
  if (first < 0) return false
  for (let at = 0; at < nodes.length; at++) {
    if ((at < first || at > last) && !isSkippedBreak(nodes as readonly Inline[], at, false)) return false
  }
  return true
}

/** C2-N-075: the blocks of `nodes` with each expanded include read as its children, recursively. */
export function expandedBlocks(nodes: readonly Node[]): readonly Node[] {
  return nodes.some((node) => node.type === 'include' && node.children !== undefined) ? nodes.flatMap(expandedNode) : nodes
}

export function expandedNode(node: Node): readonly Node[] {
  return node.type === 'include' && node.children !== undefined ? expandedBlocks(node.children) : [node]
}

/** The blocks of `list` that write something, an expanded include read as its children: `list` itself where all of them do. */
export function visibleBlocks(r: Render, list: readonly Node[]): readonly Node[] {
  const visible = (node: Node): boolean => isVisible(r, node)
  let all = true
  for (const node of list) {
    if (node.type === 'include' && node.children !== undefined) return expandedBlocks(list).filter(visible)
    all &&= visible(node)
  }
  return all ? list : list.filter(visible)
}

/** A block that writes something. C2-H-019: a paragraph that holds only comments writes nothing. */
export function isVisible(r: Render, node: Node): boolean {
  if (INVISIBLE.includes(node.type)) return false
  if (node.type === 'paragraph' && isSilenced(r, node)) return false
  return node.type !== 'paragraph' || !onlyComments(node.children)
}

/**
 * C2-H-019: a paragraph whose content writes nothing once the profile has degraded it (C2-H-165), such as one of
 * refused links with no text. A break counts as written unless a comment line takes it (C2-H-069). Its denied
 * destinations are reported the first time it is met.
 */
export function isSilenced(r: Render, node: ParagraphNode): boolean {
  if (r.silenced.has(node)) return true
  if (PROFILES.get(r.settings.profile) === undefined || node.caption !== undefined) return false
  const children = node.children
  let silent = children.length === 0
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    // A paragraph of comments alone is left to `onlyComments`.
    if (child.type === 'link' && isEmptyDroppedLink(r, child)) silent = true
    else if (child.type !== 'comment' && (!isBreak(child) || !isSkippedBreak(children, at, false))) return false
  }
  if (!silent) return false
  r.silenced.add(node)
  for (const child of node.children) if (child.type === 'link') isDenied(r, child.href ?? '', child)
  return true
}

/** C2-H-020: a block image is a bare `<img>`; one whose reference does not resolve is text and keeps its `<p>`. */
export function isBareImage(node: ParagraphNode): boolean {
  if (node.role !== 'image' || node.dir !== undefined) return false
  // A block image that a profile degraded holds its text and keeps its `<p>` (C2-H-165).
  for (const child of node.children) {
    if (child.type === 'image') return child.key === undefined || renderDestination(child).href !== undefined
  }
  return false
}

/** A paragraph that is written as `<p>`. A captioned one is a figure (C2-H-062), so no one-line rule takes it. */
export function isTextParagraph(node: Node | undefined): node is ParagraphNode {
  return node !== undefined && node.type === 'paragraph' && !isBareImage(node) && node.caption === undefined
}

/** C2-H-008: a body that writes nothing keeps one empty line between its tags. */
export function* writeBody(r: Render, nodes: readonly Node[], level: number): BlockWriter {
  const before = r.count
  yield* writeBlocks(r, nodes, level)
  if (r.count === before) rawLine(r, '')
}

export function paragraphHtml(r: Render, node: ParagraphNode, inner = inlineHtml(r, node.children)): string {
  const tail = r.backlinkHost === node ? r.backlinks : ''
  const open = isPlain(r, node) ? '<p>' : `<p${tag(r, node, { alignStyle: true })}>`
  return `${open}${inner}${tail}</p>`
}

export function headingId(node: HeadingNode): string | undefined {
  return node.attrs?.id ?? (unresolvedFallback(node) ? undefined : node.generatedId)
}

/** C2-A-134: under `roundtrip` a carrier says whether the id of a heading was authored or generated. */
export function idCarriers(r: Render, node: HeadingNode): Pair[] {
  if (!r.settings.roundtrip || headingId(node) === undefined) return []
  return [[node.attrs?.id === undefined ? 'data-carve-generated-id' : 'data-carve-explicit-id', null]]
}

/** C2-H-208: under `roundtrip` a heading carries its rendered element level minus N. */
function sourceLevel(r: Render, node: HeadingNode): number | undefined {
  const level = node.level - r.settings.headingShift
  return r.settings.roundtrip && r.settings.headingShift !== 0 ? level : undefined
}

/** C2-H-021: `h1` to `h6`, and above them a `div` that keeps the true level. `inSection`: the section carries the id. */
export function headingHtml(r: Render, node: HeadingNode, inSection: boolean): string {
  const { open, close } = headingTags(r, node, inSection)
  return open + inlineHtml(r, node.children) + close
}

export function headingTags(r: Render, node: HeadingNode, inSection: boolean): { open: string, close: string } {
  const level = node.level
  const name = level <= MAX_HEADING_ELEMENT ? `h${level}` : 'div'
  const source = sourceLevel(r, node)
  // The heading of a section that carries no attribute of its own, which is the usual one.
  if (inSection && level <= MAX_HEADING_ELEMENT && source === undefined && isPlain(r, node)) {
    return { open: `<${name}>`, close: `</${name}>` }
  }
  const element: Pair[] = level <= MAX_HEADING_ELEMENT ? [] : [['role', 'heading'], ['aria-level', String(level)]]
  const carriers = inSection ? [] : idCarriers(r, node)
  // The source level follows the id carrier and stands before the role (C2-H-208).
  const structural = source === undefined ? [...element, ...carriers]
    : [...carriers, ['data-carve-source-level', String(source)] satisfies Pair, ...element]
  const parts: TagParts = { structural, id: inSection ? null : headingId(node) ?? null, alignStyle: true }
  return { open: `<${name}${tag(r, node, parts)}>`, close: `</${name}>` }
}

const HTML_COMMENT = /<!--[\s\S]*?-->/g
const IMG_TAG = /<img(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*\/?>/g

/** C2-H-018: the content of a paragraph written bare, or its `<p>` where the bare run would import as image paragraphs. */
export function bareParagraph(r: Render, node: ParagraphNode, html: string): string {
  // A raw carrier alone reads as a block. Keep the paragraph in a tight list's round-trip HTML.
  if (r.settings.roundtrip && !r.settings.rawHtml && node.children.some(child => child.type === 'raw_inline') &&
      node.children.every(child => child.type === 'raw_inline' && child.format === 'html' ||
        child.type === 'text' && /^[\t\n\f\r ]*$/u.test(child.value) || child.type === 'soft_break')) {
    return paragraphHtml(r, node, html)
  }
  if (!html.includes('<img')) return html
  // Exception C2-M-013: a run of only `<img>` elements, whitespace and comments imports as one image paragraph per image.
  const solid = html.replace(HTML_COMMENT, '')
  const rest = solid.replace(IMG_TAG, '')
  if (rest.length === solid.length || rest.replaceAll('&nbsp;', ' ').trim() !== '') return html
  return paragraphHtml(r, node, html)
}

/** C2-H-154: the title of the opener and then its label, each only when the author wrote it. */
export function* writeTitle(r: Render, node: AdmonitionNode | DivNode | DirectiveNode, level: number, id: string | null): BlockWriter {
  const title = node.title === undefined ? undefined : yield { content: node.title }
  titleLines(r, node, level, id, title)
}

export function titleLines(r: Render, node: AdmonitionNode | DivNode | DirectiveNode, level: number, id: string | null,
  title: string | undefined): void {
  if (title !== undefined) {
    line(r, level, `<p class="admonition-title"${id === null ? '' : ` id="${attr(r, 'id', id)}"`}>${title}</p>`)
  }
  const label = node.groupLabel
  if (label !== undefined) line(r, level, `<p class="div-label">${escapeText(label)}</p>`)
}

/** C2-H-065: a caption with one paragraph writes it bare; with several blocks every paragraph gets `<p>`. */
export function* captionLine(r: Render, caption: CaptionNode, name: string, level: number): BlockWriter {
  const blocks = caption.children.filter((block) => isVisible(r, block))
  const first = blocks[0]
  if (blocks.length === 1 && isTextParagraph(first)) {
    line(r, level, `<${name}>${yield { content: first.children }}</${name}>`)
    return
  }
  line(r, level, `<${name}>`)
  yield* writeBlocks(r, blocks, level + 1)
  line(r, level, `</${name}>`)
}

/** C2-H-133: an unexpanded include with no caption, which is written bare where a paragraph at its place would be. */
export function isIncludeParagraph(node: Node | undefined): node is IncludeNode {
  return node !== undefined && node.type === 'include' && node.children === undefined && node.caption === undefined
}

/** C2-H-133: the paragraph of an unexpanded include, bare or with `<p>`. */
export function includeParagraph(r: Render, node: IncludeNode, bare: boolean): string {
  loss(r, node, 'include-unresolved', includeMessage('include-unresolved', { path: node.path }))
  const text = escapeText(includeSource(node))
  // C2-H-016: the paragraph is a block element and carries its source line; the attributes of the directive are not written.
  return bare ? text : `<p${tag(r, node, { bare: true })}>${text}</p>`
}

/** Writes `nodes` through the block dispatcher of the render (html-blocks.ts). */
export function writeBlocks(r: Render, nodes: readonly Node[], level: number): BlockWriter {
  return r.blockWriter(r, nodes, level)
}

/** At a document boundary, consume each inline slot and return its HTML to the suspended block. */
export function finishBlock(r: Render, block: BlockWriter): void {
  const writer = resumeContent(r, block)
  let result = writer.next()
  while (!result.done) {
    let html: string
    try { html = inlineHtml(r, result.value.content) }
    catch (error) { result = writer.throw(error); continue }
    result = writer.next(html)
  }
}
