// The Markdown export: CommonMark with the GFM tables, task lists, strikethrough and footnotes. What Markdown cannot
// spell falls back to inline HTML (escaped where it is author content) or flattens, and the flattening is reported.
import {
  clean, escapeHtml, escapeRawHtml, escapeText, inlineLiteral, escapeTitle, destinationText,
  hasAttributes, delimited, inlines, verseLine, singleLine
} from './markdown-inline.ts'
import { trimEndLine, trimLine } from './markdown-line.ts'

import { trimSpaceTabEnd } from '../source.ts'

import {
  type Block, type BlockExtensionNode, type DivNode, type CaptionNode, type CodeBlockNode, type FrontmatterNode, type HeadingNode,
  type Inline,
  type InlineFootnoteNode, type ListNode, type Node, type NodeHandlers, SOURCE_ORDER, type TableCellNode, type TableNode,
  forEachSlot
} from '../ast.ts'

import { opensFrontmatter } from '../markdown-frontmatter.ts'
import { write } from '../write.ts'

import {
  fillRows, flattenedLosses, listTableAsTable, listTableCaption, listTableDivAsTable, listTableLabel, listTableRows, listTableSpanSource,
} from './list-table.ts'

import { isCandidate } from './markdown-autolinks.ts'

import { gfmNoteLabels } from './markdown-note-labels.ts'
import { headingSlugs } from './markdown-slugs.ts'
import { collectNoteLabels, writtenLists } from './note-labels.ts'
import { type PlacedCell, type PlacedRow, type PlacedTable, placeTable } from './table-slots.ts'
import { UsedDefinitions } from './used-definitions.ts'

import {
  allowedDestination, descend, dispatch, eachNode, expansionKey, type Exporter, footnoteDefinitions, isUnresolved, loss,
  plainInlineText,
  profileAdmitsBlock, rawDropped, slotsHoldInclude, stripBidi, unexpandedInclude, withoutStrong
} from './common.ts'

export interface MarkdownState {
  x: Exporter
  /** Heading slugs by the id the document gave each heading: GFM has no id syntax, so a link uses the GFM slug. */
  slugs: Map<string, string>
  footnotes: Set<string>
  /** The GFM label of each note label (`gfmNoteLabels`). */
  noteLabels: ReadonlyMap<string, string>
  reservedFootnoteKeys: Set<string>
  inlineNotes: Map<InlineFootnoteNode, { key: string, definition: string }>
  nextInlineNote: number
  /** The keys of resolved references. */
  referenced: Set<string>
  /** Set where the document holds an included file, whose keys are its own. */
  usedDefinitions: UsedDefinitions | undefined
  abbrDepth: number
  /** The (term, expansion) pairs written as `<abbr>` or refused by the derived-text budget, which reports that. */
  usedExpansions: Set<string>
  /** Above 0 while the children of an inline node are written. */
  inlineLevel: number
  /** The delimiter runs open around the inline being written. */
  open: string[]
  /** Text on both sides separates this mark from enclosing star runs. */
  starSeparated: boolean
  /** The children of the innermost star run being written as delimiters. */
  starChildren: readonly Inline[] | undefined
  /** An inline HTML mark separates the current run from its enclosing run. */
  htmlBoundary: boolean
  /** The current emphasis contains exactly one strong child, so their stars may form one run. */
  combinedStrong: boolean
  /** Inside a table cell or a heading, which hold one line: a hard break is `<br>` and a soft break a space. */
  singleLine: number
  /** Literal underscores that could pair across flattened inline nodes. */
  underscorePairs: Map<Inline, ReadonlySet<number>> | undefined
  /** Whether any text of the document could open a GFM autolink, so a document without one skips the line views. */
  autolinkCandidates: boolean
  /** Literal `:`, `.` and `@` that would open a GFM autolink, decided once per outermost inline list. */
  autolinks: Map<Inline, ReadonlySet<number>> | undefined
  autolinkLine: boolean
  /** Inside a line of a line block, whose spaces keep their columns (C2-H-043). */
  verse: boolean
  /** A block quote keeps its authored empty lines after raw HTML, as the 0.1 exporter did. */
  quoteDepth: number
  /** The list items and notes around the block being written. */
  containerDepth: number
  /** The opt-in 0.1 Markdown carrier mode. */
  roundtrip: boolean
  /** Number of carried colon fences around the current block. */
  carrierDepth: number
  /** Admonition carrier pairs the current GFM importer can restore around this block. */
  admonitionDepth: number
}

/**
 * Keeps a paragraph line from reading as a block of its own: a list marker, a quote, a heading, a thematic break, a
 * setext underline, a footnote definition, or code by its indentation. Spaces and tabs at the edges of a line are
 * layout and go.
 */
function protectLine(line: string, first: boolean): string {
  let text = line.replace(/^[ \t]+/u, '')
  text = trimSpaceTabEnd(text)
  // A hard break keeps its backslash as the last character of the line, with no space before it.
  let backslashes = 0
  while (text[text.length - 1 - backslashes] === '\\') backslashes++
  if (backslashes % 2 === 1) text = `${trimSpaceTabEnd(text.slice(0, -1))}\\`
  if (text === '') return text
  text = text
    .replace(/^\|/u, '\\|')
    .replace(first ? /^([-+])(?=[ \t]|$)/u : /^([-+])(?=[ \t]+\S)/u, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/u, '$1\\$2')
    .replace(/^>/u, '\\>')
    .replace(/^(#{1,6})(?=[ \t]|$)/u, '\\$1')
    .replace(/^(\[\^(?:[^\]\\]|\\.)+\]):/u, '$1\\:')
  if (/^([-_*])(?:[ \t]*\1){2,}[ \t]*$/u.test(text)) text = `\\${text}`
  else if (!first && /^(?:=+|-+)[ \t]*$/u.test(text)) text = `\\${text}`
  return text
}

/** A GFM table delimiter row: one cell makes a table of any line above it, more cells need a pipe in that line. */
function isDelimiterRow(line: string, above: string): boolean {
  if (!/^[ \t|:-]+$/u.test(line)) return false
  const cells = line.trim().replace(/^\||\|$/gu, '').split('|')
  return (cells.length === 1 || above.includes('|')) && cells.every(cell => /^:?-+:?$/u.test(cell.trim()))
}

function protectLines(text: string): string[] {
  // An empty line is one whose content was dropped, and it is not written.
  let above: string | undefined
  return text.split('\n').map((line) => {
    const written = protectLine(line, above === undefined)
    const previous = above
    if (written !== '') above = line
    if (previous === undefined || written.startsWith('\\') || !isDelimiterRow(line, previous)) return written
    return written.includes('|') ? written.replace('|', '\\|') : `\\${written}`
  })
}

/** A blank line in escaped raw HTML starts a new paragraph, so each part is protected on its own. */
function rawParagraphs(text: string): string {
  return text.split(/(\n(?:[ \t]*\n)+)/u).map(part => protectLines(part).join('\n')).join('')
}

export function paragraphText(text: string): string {
  const content = text.endsWith('\n') ? text.replace(/\n+$/u, '') : text
  return protectLines(content).filter((line, at, lines) => line !== '' || at === lines.length - 1).join('\n')
}

/** The Markdown written so far for a run of blocks, and the marker of the list it ends with. */
interface BlockRun {
  m: MarkdownState
  out: string
  previous: string | undefined
}

/** The blocks of a container. */
function blocks(m: MarkdownState, list: readonly Node[]): string {
  const run: BlockRun = { m, out: '', previous: undefined }
  writeBlocks(run, list)
  return run.out
}

/**
 * Two lists in a row keep apart only where their markers differ, so the second of two lists with the same bullet or
 * delimiter takes the other one. A flattened container writes its blocks into the same run, so a list after it
 * compares with the last block it wrote.
 */
function writeBlocks(run: BlockRun, list: readonly Node[]): void {
  // No callback, whose frames would overflow the call stack before the depth limit refuses the tree.
  const { x } = run.m
  descend(x)
  try { for (const node of list) writeBlock(run, node) } finally { x.depth-- }
}

function writeBlock(run: BlockRun, node: Node): void {
  const flat = FLATTENED[node.type] as ((node: Node, run: BlockRun) => void) | undefined
  if (flat !== undefined) {
    writeFlat(run, node, flat)
  } else if (node.type === 'list') {
    const mark = listMark(node)
    const used = run.previous === mark ? alternateMark(mark) : mark
    run.out += block(run.m, node, used)
    run.previous = used
  } else {
    writeText(run, block(run.m, node))
  }
}

/** A flattened container keeps its sibling run, with optional source comments around that run. */
function writeFlat(run: BlockRun, node: Node, flat: (node: Node, run: BlockRun) => void): void {
  const markers = carrierMarkers(run.m, node)
  const protectedAdmonition = markers !== undefined && node.type === 'admonition'
  if (markers === undefined || node.type !== 'admonition') attributesLoss(run.m, node)
  if (markers !== undefined) run.out += markers.head
  if (markers !== undefined) run.m.carrierDepth++
  if (protectedAdmonition) run.m.admonitionDepth++
  try { flat(node, run) } finally {
    if (markers !== undefined) run.m.carrierDepth--
    if (protectedAdmonition) run.m.admonitionDepth--
  }
  if (markers !== undefined) {
    run.out += markers.tail
    run.previous = undefined
  }
}

function writeText(run: BlockRun, written: string): void {
  if (written === '') return
  run.out += written
  run.previous = undefined
}

function listMark(node: ListNode): string {
  if (node.marker.kind === 'ordered') return node.marker.delimiter === ')' ? ')' : '.'
  return node.marker.char === '*' ? '*' : String(node.marker.char) === '+' ? '+' : '-'
}

function alternateMark(mark: string): string {
  return mark === '.' ? ')' : mark === ')' ? '.' : mark === '-' ? '*' : '-'
}

const ATTRIBUTE_BLOCKS: ReadonlySet<string> = new Set([
  'heading', 'paragraph', 'code_block', 'block_quote', 'list', 'table', 'thematic_break', 'admonition', 'directive', 'line_block',
  'definition_list', 'figure_group',
])

function attributesLoss(m: MarkdownState, node: Node): void {
  if (ATTRIBUTE_BLOCKS.has(node.type) && hasAttributes(node.attrs)) {
    loss(m.x, node, 'markdown-attributes-dropped', 'Dropped block attributes in Markdown')
  }
}

function block(m: MarkdownState, node: Node, mark?: string): string {
  if (m.roundtrip && node.type === 'figure_group') {
    attributesLoss(m, node)
    return carriedFigure(m, node)
  }
  if (m.roundtrip && node.type === 'line_block') {
    attributesLoss(m, node)
    return carriedLineBlock(m, node)
  }
  if (node.type === 'list' && mark !== undefined) {
    attributesLoss(m, node)
    return list(m, node, mark)
  }
  if (FLATTENED[node.type] !== undefined) return flattened(m, node)
  attributesLoss(m, node)
  return dispatch(BLOCKS, node, m) ?? ''
}

/** A flattened container written on its own, outside a run of its siblings. */
function flattened(m: MarkdownState, node: Node): string {
  const run: BlockRun = { m, out: '', previous: undefined }
  writeBlock(run, node)
  return run.out
}

/** The canonical writer supplies source fences, so the carrier follows every container spelling. */
function carriesSourceFence(node: Node): node is Extract<Block, { children: Block[] }> {
  if (node.type === 'div') return listTableDivAsTable(node) === undefined
  return node.type === 'admonition' || node.type === 'directive' || node.type === 'line_block' || node.type === 'figure_group'
}

/** Escapes the only sequence that could close a carrier comment early. */
function carrierComment(line: string): string {
  const escaped = line.replace(/--(\\*)>/gu, (_match, slashes: string) => `--${slashes}\\>`)
  return `<!-- carve: ${escaped} -->\n`
}

function carrierMarkers(m: MarkdownState, node: Node): { head: string, tail: string } | undefined {
  if (!m.roundtrip || !carriesSourceFence(node)) return undefined
  // The GFM importer pairs admonitions only; an inner unsupported pair would invalidate its outer pair.
  if (m.admonitionDepth > 0 && node.type !== 'admonition') return undefined
  const bodyless = { ...node, children: [] }
  let source: string
  try { source = write({ type: 'document', astVersion: '3.0', children: [bodyless] }) } catch { return undefined }
  const lines = source.trimEnd().split('\n')
  const open = lines.findIndex((line) => /^:{3,}(?: |$)/u.test(line))
  let close = -1
  for (let at = open + 1; at < lines.length; at++) if (/^:{3,}$/u.test(lines[at]!)) close = at
  if (open < 0 || close <= open) return undefined
  const width = ':'.repeat(3 + m.carrierDepth)
  const widen = (line: string): string => line.replace(/^:{3,}/u, width)
  return {
    head: lines.slice(0, open).map(carrierComment).join('') + carrierComment(widen(lines[open]!)),
    tail: carrierComment(widen(lines[close]!)) + lines.slice(close + 1).filter(Boolean).map(carrierComment).join(''),
  }
}

/** A figure group is written as panels, but its source fence still brackets those panels. */
function carriedFigure(m: MarkdownState, node: Node & { type: 'figure_group' }): string {
  const markers = carrierMarkers(m, node)
  if (markers === undefined) {
    if (m.admonitionDepth > 0) loss(m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
    return dispatch(BLOCKS, node, m) ?? ''
  }
  m.carrierDepth++
  let body = ''
  try { for (const child of node.children) body += panel(m, child) } finally { m.carrierDepth-- }
  if (node.caption !== undefined) loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
  const caption = node.caption === undefined ? '' : strongLine(captionText(m, node.caption))
  return `${markers.head}${body}${markers.tail}${caption}`
}

/** A line block is not flattened by the writer, but its Markdown lines still lose the container. */
function carriedLineBlock(m: MarkdownState, node: Node & { type: 'line_block' }): string {
  const body = dispatch(BLOCKS, node, m) ?? ''
  const markers = carrierMarkers(m, node)
  if (markers === undefined && m.admonitionDepth > 0) {
    loss(m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
  }
  return markers === undefined ? body : `${markers.head}${body}${markers.tail}`
}

/** The containers Markdown has no form for: their title lines and blocks join the blocks around them. */
const FLATTENED: NodeHandlers<void, BlockRun> = {
  section: (node, run) => writeBlocks(run, node.children),
  admonition: (node, run) => titled(run, node.title, node.groupLabel, node.children),
  directive: (node, run) => titled(run, node.title, node.groupLabel, node.children),
  div: (node, run) => {
    const converted = listTableDivAsTable(node)
    if (converted !== undefined) {
      writeText(run, `${node.groupLabel === undefined ? '' : strongLine(escapeText(node.groupLabel))}${table(run.m, converted)}`)
      return
    }
    loss(run.m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
    titled(run, node.title, node.groupLabel, node.children)
  },
  definition_list: (node, run) => {
    for (const child of node.children) {
      if (child.type === 'definition_term') writeText(run, strongLine(inlines(run.m, child.children)))
      else if (child.type === 'definition_description') writeBlocks(run, child.children)
    }
  },
  include: (node, run) => {
    if (node.children !== undefined) writeBlocks(run, node.children)
    else writeText(run, captioned(run.m, node, `${paragraphText(escapeText(unexpandedInclude(run.m.x, node)))}\n\n`, node.caption, '\n'))
  },
  block_extension: (node, run) => {
    const converted = listTableAsTable(node)
    if (converted === undefined) writeBlocks(run, node.fallback.length > 0 ? node.fallback : node.children)
    else {
      const label = typeof node.props?.['label'] === 'string' ? strongLine(escapeText(node.props['label'])) : ''
      writeText(run, `${label}${table(run.m, converted)}`)
    }
  },
}

function titled(run: BlockRun, title: readonly Inline[] | undefined, groupLabel: string | undefined, children: readonly Node[]): void {
  writeText(run, titleLines(run.m, title, groupLabel))
  writeBlocks(run, children)
}

const BLOCKS: NodeHandlers<string, MarkdownState> = {
  heading: (node, m) => heading(m, node),
  paragraph: (node, m) => {
    const text = paragraphText(inlines(m, node.children))
    // A paragraph that writes nothing, such as one holding only a comment, adds no blank lines.
    return text === '' && node.caption === undefined ? '' : captioned(m, node, `${text}\n\n`, node.caption, '\n')
  },
  // C2-A-222: a leaf extension with no handler is its label, as an inline extension is its content.
  leaf_extension: (node, m) => {
    const text = paragraphText(inlines(m, node.children))
    return text === '' ? '' : `${text}\n\n`
  },
  code_block: (node, m) => captioned(m, node, codeBlock(m, node), node.caption, '\n'),
  block_quote: (node, m) => captioned(m, node, blockQuote(m, node.children), node.caption, '\n\n'),
  list: (node, m) => list(m, node, listMark(node)),
  thematic_break: (_node, _m) => '---\n\n',
  table: (node, m) => table(m, node),
  line_block: (node, m) => {
    const lines = node.children.filter((line) => line.type === 'line').map((line) =>
      paragraphText(verseLine(m, line.children.at(-1)?.type === 'hard_break' ? line.children.slice(0, -1) : line.children)))
    return lines.length === 0 ? '' : `${lines.join(m.singleLine > 0 ? '<br>' : '\\\n')}\n\n`
  },
  figure_group: (node, m) => {
    let out = ''
    for (const child of node.children) out += panel(m, child)
    if (node.caption !== undefined) {
      loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
      out += strongLine(captionText(m, node.caption))
    }
    return out
  },
  raw_block: (node, m) => {
    if (node.format !== 'html') {
      rawDropped(m.x, node, true)
      return ''
    }
    loss(m.x, node, 'raw-html-escaped', 'Escaped raw HTML in Markdown')
    const raw = rawParagraphs(escapeRawHtml(m.quoteDepth > 0 ? node.value : node.value.replace(/^(?:[ \t]*\n)+/u, '')))
    const text = m.quoteDepth > 0 ? raw.replace(/\n$/u, '') : trimEndLine(raw)
    return text === '' ? '' : `${text}\n\n`
  },
  abbreviation_def: (node, m) => {
    // The uses can follow the definition, so `dropUsedDefinitions` takes this back once they are written.
    if (profileAdmitsBlock(m.x, node.type)) {
      loss(m.x, node, 'markdown-abbreviation-dropped', 'Dropped an abbreviation definition that nothing uses in Markdown')
    }
    return ''
  },
  frontmatter: (node, m) => {
    metadataLoss(m.x, node)
    return ''
  },
  link_reference_definition: (node, m) => {
    if (!profileAdmitsBlock(m.x, node.type)) return ''
    if (m.usedDefinitions?.has(node) ?? m.referenced.has(node.key)) return ''
    const allowed = allowedDestination(m.x, stripBidi(clean(node.href)), node)
    const href = allowed === '' ? '<>' : destinationText(allowed)
    const title = node.tooltip === undefined ? '' : ` "${escapeTitle(node.tooltip)}"`
    return `[${node.key.replace(/[[\]\\]/gu, '\\$&')}]: ${href}${title}\n\n`
  },
}

/** `text` on a line of its own in bold, or nothing where it is empty. */
function strongLine(text: string): string {
  const run = trimLine(delimited(text.replace(/\n/gu, ' '), '**', 'strong'))
  return run === '' ? '' : `${run}\n\n`
}

function titleLines(m: MarkdownState, title: readonly Inline[] | undefined, groupLabel: string | undefined): string {
  let out = title === undefined ? '' : strongLine(singleLine(m, () => inlines(m, unwrapStrong(title))))
  if (groupLabel !== undefined && groupLabel !== '') out += strongLine(escapeText(groupLabel))
  return out
}

function captionText(m: MarkdownState, caption: CaptionNode): string {
  return singleLine(m, () => trimLine(caption.children.map((child) =>
    child.type === 'paragraph' ? inlines(m, child.children) : trimLine(blocks(m, [child]))).join(' ')))
}

/** A host with its caption after it, as a paragraph of its own; Markdown has no caption, so this is reported. */
function captioned(m: MarkdownState, host: Node, written: string, caption: CaptionNode | undefined, separator: string): string {
  if (caption === undefined) return written
  loss(m.x, host, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
  // CARVE-P11-025: the flattened caption starts a line, so it is protected like a paragraph line.
  const text = protectLine(captionText(m, caption), true)
  return `${trimEndLine(written)}${text === '' ? '' : separator}${text}\n\n`
}

/** A panel of a figure group: the host, then its caption emphasized, subordinate to the group's bold one. */
function panel(m: MarkdownState, node: Block): string {
  const caption = node.type === 'paragraph' || node.type === 'code_block' || node.type === 'block_quote' ? node.caption : undefined
  if (caption === undefined) return block(m, node)
  loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
  const text = trimLine(delimited(captionText(m, caption), '*', 'em'))
  return `${withoutCaption(node, () => block(m, node))}${text === '' ? '' : `${text}\n\n`}`
}

function heading(m: MarkdownState, node: HeadingNode): string {
  // Tree text can contain line breaks even though a Markdown heading occupies one line.
  let text = trimLine(singleLine(m, () => inlines(m, node.children)).replace(/[\r\n]+/gu, ' '))
  // A closing run of `#` would be read as the optional closing sequence.
  text = text.replace(/(^|[ \t])(#+)$/u, '$1\\$2')
  return `${'#'.repeat(Math.min(node.level, 6))}${text === '' ? '' : ` ${text}`}\n\n`
}

/** In a container a tab can be one column wide, so a fence behind it can still close the block. */
function fence(content: string, marker: string, contained: boolean): string {
  let longest = 0
  for (const [, space = '', run = ''] of content.matchAll(/^([ \t]{0,3})(`+|~+)/gmu)) {
    if (run.startsWith(marker) && (contained || !space.includes('\t'))) longest = Math.max(longest, run.length)
  }
  return marker.repeat(Math.max(3, longest + 1))
}

/** The info string of a fence: the language, the title in quotes where there is a language, and the group label. */
function fenceInfo(m: MarkdownState, node: CodeBlockNode): string {
  const token = clean(node.syntax ?? '').split(/[ \t\n]/u)[0] ?? ''
  // An attribute line's title wins over the one in the fence header, as in HTML.
  const keyTitle = node.attrs?.keyValues?.find(([key]) => key === 'title')?.[1]
  const title = keyTitle ?? (node.title === undefined ? undefined : plainInlineText(m.x, node.title))
  let info = token
  if (title !== undefined && token !== '') info += ` "${escapeTitle(title)}"`
  else if (title !== undefined) loss(m.x, node, 'fence-title-dropped', 'Dropped a code fence title without a language in Markdown')
  const label = node.groupLabel ?? ''
  return label === '' ? info : `${info} [${clean(label).replace(/[[\]]/gu, '')}]`
}

function codeBlock(m: MarkdownState, node: CodeBlockNode): string {
  const content = clean(node.value)
  const info = fenceInfo(m, node)
  const delimiter = fence(content, info.includes('`') ? '~' : '`', m.quoteDepth + m.containerDepth > 0)
  const separator = delimiter.startsWith('~') && info.startsWith('~') ? ' ' : ''
  const body = content === '' || content.endsWith('\n') ? content : `${content}\n`
  return `${delimiter}${separator}${info}\n${body}${delimiter}\n\n`
}

function blockQuote(m: MarkdownState, children: readonly Block[]): string {
  m.quoteDepth++
  try { return quote(blocks(m, children)) } finally { m.quoteDepth-- }
}

function quote(inner: string): string {
  const lines = inner.replace(/\n+$/u, '').split('\n')
  return `${lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')}\n\n`
}

/** Puts `marker` before the first line and indents the others by `pad`; an empty line takes no indentation. */
export function withMarker(marker: string, content: string, pad: number): string {
  const lines = content.replace(/\n+$/u, '').split('\n')
  const indent = ' '.repeat(pad)
  return `${lines.map((line, at) => (at === 0 ? trimEndLine(`${marker}${line}`) : line === '' ? '' : `${indent}${line}`)).join('\n')}\n`
}

/** CommonMark reads at most nine digits in a marker, and takes the number of the first item alone. */
function itemNumber(count: number): number {
  return count > 999_999_999 ? 1 : count
}

function list(m: MarkdownState, node: ListNode, mark: string): string {
  const marker = node.marker
  const ordered = marker.kind === 'ordered'
  if (ordered && marker.style !== undefined && marker.style !== '1') {
    loss(m.x, node, 'list-style-dropped', `Dropped the ordered list style "${marker.style}" in Markdown`)
  }
  const tight = node.spacing === 'tight' && !paragraphsAllWrapped(node)
  const bullet = mark
  const delimiter = mark
  const start = marker.start ?? 1
  let out = ''
  for (const [at, item] of node.children.entries()) {
    if (!tight && at > 0) out += '\n'
    let prefix: string
    if (ordered) prefix = `${itemNumber(start + at)}${delimiter} `
    else prefix = `${bullet} `
    const pad = prefix.length
    if (item.task !== undefined) prefix += item.task.mark === 'x' || String(item.task.mark) === 'X' ? '[x] ' : '[ ] '
    m.containerDepth++
    const content = itemContent(m, item.children, tight, bullet)
    m.containerDepth--
    out += withMarker(prefix, content, pad)
  }
  return `${out}\n`
}

/** A paragraph of comments alone writes nothing. */
function visibleParagraph(block: Block): boolean {
  return block.type === 'paragraph' && block.children.some((inline) => inline.type !== 'comment')
}

// An unresolved include renders bare like a tight paragraph.
const BARE_IN_TIGHT: ReadonlySet<string> = new Set(['paragraph', 'include'])

/**
 * A tight list writes a paragraph bare only as the first block of its item (C2-H-034). Where no item starts with one,
 * every paragraph has `<p>`, which Markdown gives only a loose list.
 */
function paragraphsAllWrapped(node: ListNode): boolean {
  return node.children.every((item) => !BARE_IN_TIGHT.has(item.children.find((block) => block.type !== 'comment')?.type ?? ''))
    && node.children.some((item) => item.children.some(visibleParagraph))
}

const INTERRUPTERS = [/^>/u, /^#{1,6}(?:[ \t]|$)/u, /^(?:`{3,}|~{3,})/u, /^[-*+][ \t]+\S/u, /^1[.)][ \t]+\S/u, /^(?:\*[ \t]*){3,}$/u]
const DELIMITER_ROW = /^\|(?:[ \t]*:?-+:?[ \t]*\|)+$/u
const TABLE_MAY_FOLLOW: ReadonlySet<string> = new Set(['paragraph', 'heading', 'code_block', 'thematic_break'])

function lastLine(text: string): string {
  return text.split('\n').filter((line) => trimLine(line) !== '').at(-1) ?? ''
}

/** Whether a tight item may write `written` right under the block above, with no blank line that makes it loose. */
function separatorCanGo(written: string, above: string | undefined, aboveWritten: string): boolean {
  const [first = '', second = ''] = written.split('\n')
  if (first.startsWith('|')) return DELIMITER_ROW.test(second) && above !== undefined && TABLE_MAY_FOLLOW.has(above)
  if (above === 'code_block' || above === 'thematic_break' || above === 'heading') return true
  if (first.startsWith('>') && lastLine(aboveWritten).startsWith('>')) return false
  return INTERRUPTERS.some((opener) => opener.test(first))
}

/** The blocks of an item; a tight item drops the blank line between two blocks wherever the second interrupts. */
function itemContent(m: MarkdownState, children: readonly Block[], tight: boolean, mark: string): string {
  let out = ''
  let above: string | undefined
  let aboveWritten = ''
  const run: BlockRun = { m, out: '', previous: undefined }
  for (const child of children) {
    run.out = ''
    writeBlock(run, child)
    let written = run.out
    if (written === '') continue
    if (tight && child.type === 'thematic_break' && (above === 'paragraph' || above === 'block_quote')) written = '***\n\n'
    // `- ---` is a thematic break on its own, which would end the list.
    if (above === undefined && mark === '-' && child.type === 'thematic_break') written = '***\n\n'
    if ((tight || above === 'list') && out.endsWith('\n\n') && separatorCanGo(written, above, aboveWritten)) {
      out = out.slice(0, -1)
    }
    out += written
    above = child.type
    aboveWritten = written
  }
  return out
}

function cellText(m: MarkdownState, cell: TableCellNode): string {
  for (const { node, lost } of flattenedLosses(cell)) {
    if (lost === 'caption') loss(m.x, node, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
    else loss(m.x, node, 'markdown-container-flattened', 'Flattened a container in Markdown')
  }
  const text = singleLine(m, () => cell.children.map((child) =>
    child.type === 'cell_paragraph' ? inlines(m, child.children) : cellBlockText(m, child)).join(' '))
  return escapePipes(trimLine(text.replace(/[\r\n]/gu, ' ')))
}

function cellBlockText(m: MarkdownState, child: Block): string {
  if (child.type === 'code_block') {
    const content = child.value.replace(/\r\n|\r|\n/gu, ' ')
    const code = trimLine(/[\\`*~\[\]_<&]/u.test(content) ? escapeText(content) : clean(content))
    if (child.caption === undefined) return code
    loss(m.x, child, 'markdown-caption-flattened', 'Flattened a caption in Markdown')
    return [code, captionText(m, child.caption)].filter((part) => part !== '').join(' ')
  }
  return trimLine(blocks(m, [child])).replace(/\n+/gu, ' ')
}

/** GFM splits a row on every `|` that no backslash escapes, code spans included. */
function escapePipes(cell: string): string {
  let out = ''
  for (let at = 0; at < cell.length; at++) {
    const ch = cell[at]!
    out += ch === '|' ? '\\|' : ch
  }
  return out
}

function cellLosses(m: MarkdownState, { cell, column }: PlacedCell, rowHeads: number, isHeader: boolean): void {
  const source = cell.span === undefined ? undefined : listTableSpanSource(cell)
  if (source !== undefined || (cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1) {
    loss(m.x, source ?? cell, 'table-span-flattened', 'Flattened a spanned table cell while rendering markdown')
  }
  // C2-H-056: a cell that starts in a row header column is a header cell too.
  const header = cell.header || (cell.span === undefined && column < rowHeads)
  if (!isHeader && header) loss(m.x, cell, 'table-header-cell-demoted', 'Wrote a header cell as an ordinary cell in Markdown')
}

/** The text of each slot of a row; a slot that a cell to the left or above covers is empty. */
function tableCells(m: MarkdownState, { group, cells }: PlacedRow, isHeader: boolean): string[] {
  const rowHeads = group.type === 'table_body' ? group.rowHeadColumns ?? 0 : 0
  const written: string[] = []
  for (const placed of cells) {
    cellLosses(m, placed, rowHeads, isHeader)
    while (written.length < placed.slot) written.push('')
    written.push(placed.cell.span === undefined ? cellText(m, placed.cell) : '')
  }
  return written
}

/** The header row, the first row when it is all header cells, and the other rows. */
function tableRows(m: MarkdownState, placed: PlacedTable): { header: string[] | undefined, rows: string[][] } {
  let header: string[] | undefined
  const rows: string[][] = []
  for (const entry of placed.rows) {
    const { row, group } = entry
    const isHeader = row.children.length > 0 && row.children.every((cell) => cell.header || cell.span !== undefined)
    // A joining span mark holds no header flag, but with the header mark it makes its row a head row (C2-B-174).
    if (isHeader && (header !== undefined || rows.length > 0)
      && (group.type === 'table_head' || row.children.some((cell) => cell.header))) {
      loss(m.x, row, 'table-header-row-demoted', 'Wrote a header row as an ordinary row in Markdown')
    }
    const cells = tableCells(m, entry, isHeader)
    if (isHeader && header === undefined && rows.length === 0) header = cells
    else rows.push(cells)
  }
  return { header, rows }
}

/** A table without a header row: each column takes the alignment of its first cell that has one, as 0.1 wrote it. */
function bodyAligns(placed: PlacedTable): (string | undefined)[] {
  const aligns: (string | undefined)[] = []
  for (const { cells } of placed.rows) for (const { cell, slot } of cells) aligns[slot] ??= cell.align
  return aligns
}

const ALIGN_ROW: Readonly<Record<string, string>> = { left: ':---', center: ':---:', right: '---:' }

function table(m: MarkdownState, node: TableNode): string {
  const placed = placeTable(node)
  const { header, rows } = tableRows(m, placed)
  const width = Math.max(node.columns.length, placed.width)
  const pad = (cells: string[]): string[] => [...cells, ...Array.from({ length: width - cells.length }, () => '')]
  const line = (cells: string[]): string => `| ${pad(cells).join(' | ')} |`
  const fallback = header === undefined ? bodyAligns(placed) : []
  const align = (at: number): string => {
    const column = node.columns[at]
    return ALIGN_ROW[column?.resolvedAlign ?? column?.align ?? fallback[at] ?? ''] ?? '---'
  }
  let out = `${line(header ?? [])}\n| ${Array.from({ length: width }, (_, at) => align(at)).join(' | ')} |\n`
  for (const row of rows) out += `${line(row)}\n`
  return captioned(m, node, `${out}\n`, node.caption, '\n\n')
}

/** Runs `write` with the caption of `node` taken off; the node belongs to the export's own copy of the tree. */
function withoutCaption<T>(node: Block & { caption?: CaptionNode }, write: () => T): T {
  const caption = node.caption
  delete node.caption
  try {
    return write()
  } finally {
    if (caption !== undefined) node.caption = caption
  }
}

/** Bold in a bold title line would close the run early. */
function unwrapStrong(nodes: readonly Inline[]): Inline[] {
  // The text of an inline note goes to the footnote section, outside the strong line; footnoteSection looks the node up by identity.
  return withoutStrong(nodes, (node) => !hasAttributes(node.attrs), (node) => node.type === 'inline_footnote')
}

export function gfmLabel(m: MarkdownState, label: string): string {
  return m.noteLabels.get(label) ?? label
}

function footnoteSection(m: MarkdownState): string {
  const definitions = new Map<Node, string>()
  for (const child of footnoteDefinitions(m.x)) {
    const depth = m.x.linkDepth
    m.x.linkDepth = 0
    try {
      const label = gfmLabel(m, m.x.notes?.labelOf(child) ?? child.key)
      m.containerDepth++
      const content = blocks(m, child.children)
      m.containerDepth--
      definitions.set(child, withMarker(`[^${escapeHtml(label)}]: `, content, 4))
    } finally {
      m.x.linkDepth = depth
    }
  }
  if (definitions.size === 0 && m.inlineNotes.size === 0) return ''
  let out = ''
  const pending: Node[] = [m.x.document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    out += definitions.get(node) ?? (node.type === 'inline_footnote' ? m.inlineNotes.get(node)?.definition ?? '' : '')
    const children: Node[] = []
    forEachSlot(node, (slot) => { for (const child of slot) children.push(child) }, SOURCE_ORDER)
    for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!)
  }
  return out
}

/** Takes back the loss of each abbreviation definition whose expansion a use took. */
function dropUsedDefinitions({ x, usedExpansions }: MarkdownState): void {
  if (usedExpansions.size === 0) return
  const { entries, nodes } = x.losses
  let kept = 0
  for (const [at, node] of nodes.entries()) {
    if (node?.type === 'abbreviation_def' && usedExpansions.has(expansionKey(node.key, node.expansion))) continue
    entries[kept] = entries[at]!
    nodes[kept++] = node
  }
  entries.length = kept
  nodes.length = kept
}

function metadataLoss(x: Exporter, node: FrontmatterNode): void {
  if (node === x.leadingFrontmatter || !profileAdmitsBlock(x, node.type)) return
  loss(x, node, 'markdown-metadata-dropped', 'Dropped a metadata block that is not the leading frontmatter in Markdown')
}

/** Reports the metadata blocks of files that a note definition includes which is not written, such as a repeated one. */
function unwrittenNoteMetadata(x: Exporter): void {
  // Only an expanded include brings metadata into a note, and `notes` is set where the document holds one.
  if (x.notes === undefined) return
  const written = new Set<Node>(footnoteDefinitions(x))
  const pending: { node: Node, lost: boolean }[] = [{ node: x.document, lost: false }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next
    // A snippet can refer to a note inside one that is not written, so each note decides for itself.
    const lost = node.type === 'footnote' ? !written.has(node) : next.lost
    if (lost && node.type === 'frontmatter') metadataLoss(x, node)
    for (const child of writtenLists(x, node).flat().reverse()) pending.push({ node: child, lost })
  }
}

function frontmatter(x: Exporter): string {
  const node = x.leadingFrontmatter
  if (node === undefined || !profileAdmitsBlock(x, node.type)) return ''
  const value = node.value.endsWith('\n') ? node.value.slice(0, -1) : node.value
  return `---${node.format === 'yaml' ? '' : node.format}\n${value}\n---\n\n`
}

function collectKeys(x: Exporter): {
  footnotes: Set<string>, reservedFootnoteKeys: Set<string>, referenced: Set<string>
  autolinkCandidates: boolean, includes: boolean, numbered: boolean, extensions: BlockExtensionNode[]
} {
  const footnotes = new Set<string>()
  const reservedFootnoteKeys = new Set<string>()
  const referenced = new Set<string>()
  let autolinkCandidates = false
  let includes = false
  let numbered = false
  const extensions: BlockExtensionNode[] = []
  const visit = (node: Node): void => {
    if (node.type === 'footnote') {
      footnotes.add(node.key)
      reservedFootnoteKeys.add(node.key)
    } else if (node.type === 'footnote_ref') reservedFootnoteKeys.add(node.key)
    else if (node.type === 'include') includes ||= node.children !== undefined
    else if (node.type === 'block_extension') {
      extensions.push(node)
      autolinkCandidates ||= mayLabelAutolink(node)
      if (listTableRows(node) !== undefined) for (const inline of listTableCaption(node)) eachNode(inline, visit)
    } else if (node.type === 'caption_number') numbered = true
    else if ((node.type === 'link' || node.type === 'image') && node.key !== undefined && !isUnresolved(node)) referenced.add(node.key)
    else if (!autolinkCandidates) autolinkCandidates = mayAutolink(x, node as Inline | DivNode)
  }
  eachNode(x.document, visit)
  return { footnotes, reservedFootnoteKeys, referenced, autolinkCandidates, includes, numbered, extensions }
}

/** A flattened cell writes the label of a container as text. */
function mayLabelAutolink(node: DivNode | BlockExtensionNode): boolean {
  const label = node.type === 'div' ? node.groupLabel : listTableLabel(node)
  return label !== undefined && isCandidate(label)
}

/** Whether a node's text could take part in a bare autolink; an inline extension's fallback is no child of the walk. */
function mayAutolink(x: Exporter, node: Inline | DivNode): boolean {
  if (node.type === 'text' || node.type === 'literal_inline') return isCandidate(node.value)
  if (node.type === 'inline_extension') return true
  if (node.type === 'div') return mayLabelAutolink(node)
  const value = inlineLiteral(x, node)
  return value !== undefined && isCandidate(value)
}

/** `text` with a start that does not read as frontmatter: a thematic break as `***`, any other line behind a backslash. */
function guardStart(text: string): string {
  if (!opensFrontmatter(text)) return text
  if (text.startsWith('---\n')) return `***${text.slice(3)}`
  // Behind a byte-order mark, which a reader takes off: a backslash before it would escape nothing.
  return text.replace(/^\uFEFF?/u, '$&\\')
}

/** The Markdown of a resolved tree. */
export function exportMarkdown(x: Exporter, roundtrip = false): string {
  const { includes, numbered, extensions, ...keys } = collectKeys(x)
  if (numbered || includes) extensions.forEach(fillRows)
  const expanded = includes || slotsHoldInclude(extensions)
  if (expanded) {
    x.notes = collectNoteLabels(x)
    for (const { key } of x.notes.definitions) keys.reservedFootnoteKeys.add(key)
  }
  const noteLabels = gfmNoteLabels(x)
  for (const label of noteLabels.values()) keys.reservedFootnoteKeys.add(label)
  const m: MarkdownState = {
    x, slugs: headingSlugs(x), abbrDepth: 0, usedExpansions: new Set(), inlineLevel: 0, open: [], starSeparated: false, htmlBoundary: false,
    starChildren: undefined, combinedStrong: false, singleLine: 0, quoteDepth: 0, containerDepth: 0,
    roundtrip, carrierDepth: 0, admonitionDepth: 0,
    underscorePairs: undefined, autolinks: undefined, autolinkLine: false, verse: false, noteLabels,
    inlineNotes: new Map(), nextInlineNote: 1, usedDefinitions: expanded ? new UsedDefinitions(x) : undefined, ...keys,
  }
  const written = `${blocks(m, x.document.children)}${footnoteSection(m)}`
  dropUsedDefinitions(m)
  unwrittenNoteMetadata(x)
  const body = trimEndLine(written.replace(/^\n+/u, ''))
  const head = frontmatter(x)
  if (body === '') return head === '' ? '' : `${head.trimEnd()}\n`
  const text = stripBidi(`${head}${body}\n`)
  return head === '' ? guardStart(text) : text
}
