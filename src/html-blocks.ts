// The block elements of spec/0.2/html.md and the dispatcher that writes each block through the writer of its type.
import { rendererOrigin } from './resolve-extension.ts'
import {
  type AdmonitionNode, type Block, type BlockQuoteNode, type CodeBlockNode, type DefinitionDescriptionNode, type DirectiveNode,
  type DivNode, expandedBlocks, type FigureGroupNode, type ImageNode, type IncludeNode, type Inline, type LeafExtensionNode,
  type LineBlockNode, type LineNode, type ListItemNode, type ListNode, type Marker, type Node, type NodeOfType, type ParagraphNode,
  type RawBlockNode, type TableNode,
} from './ast.ts'
import { plainText, taskText } from './ast-text.ts'
import { trimWhiteSpace } from './unicode.ts'
import {
  type BlockWriter, carriesAttributes, type ContentWriter, escapeAttribute, escapeText, loseReservedNames, loss, type Pair,
  type Render, type TagParts,
} from './html-attributes.ts'
import {
  bareParagraph, captionLine, finishBlock, headingTags, includeParagraph, isBareImage, isIncludeParagraph,
  isPlain, isSilenced, isTextParagraph, line, NO_CLASSES, paragraphHtml, paragraphOpen, rawLine, tag, visibleBlocks, writeBody, writeTitle,
} from './html-block-core.ts'
import { onlyComments } from './comment-lines.ts'
import { blockExtension, RAW_WRITTEN } from './html-extensions.ts'
import { captioned, isCaptionedBlock } from './html-figures.ts'
import { degradedInlines, inlineHtml, mergedAttrs } from './html-inline.ts'
import { table } from './html-tables.ts'
import { deferredOutput } from './html-placement.ts'
import { CarveOptionError } from './options.ts'
import { copyDestination } from './resolve-extension.ts'
import { hasAuthoredName } from './resolve.ts'
import { LINE_BLOCK_CLASS, TASK_CHECKED, TASK_NO_STATE } from './tree-tables.ts'

type BlockWriters = { [T in keyof NodeOfType]?: ((r: Render, node: NodeOfType[T], level: number) => void | BlockWriter) |
  (T extends NodeOfType['comment' | 'snippet_use']['type'] ? null : never) }
type RequiredBlockWriters = { [T in Block['type']]-?: Exclude<BlockWriters[T], undefined> }
/** A node with children. */
type Parent = Extract<Node, { children: unknown[] }>

const ALPHA_STYLES = ['a', 'A', 'i', 'I']
const GROUP_CLASSES: readonly string[] = ['carve-figure-group']
const PANEL_CLASSES: readonly string[] = ['carve-figure-panel']

/** Writes `node` through the writer of its type, where it has one. */
export function writeBlock<T extends keyof NodeOfType>(r: Render, type: T, node: NodeOfType[T], level: number): void {
  const start = r.longDescriptions.length
  const writer = startBlock(r, type, node, level)
  if (writer !== undefined) finishBlock(r, writer)
  if (r.longDescriptions.length === start) return
  for (const blocks of r.longDescriptions.splice(start)) finishBlock(r, contentBlocks(r, blocks, level))
}

/** Leaves write directly. Only containers and writers with content slots need a continuation. */
function startBlock<T extends keyof NodeOfType>(r: Render, type: T, node: NodeOfType[T], level: number): void | BlockWriter {
  return isCaptionedBlock(node) ? captioned(r, node, level, NO_CLASSES) : BLOCKS[type]?.(r, node, level)
}

function* contentBlock<T extends keyof NodeOfType>(r: Render, type: T, node: NodeOfType[T], level: number): BlockWriter {
  const start = r.longDescriptions.length
  const writer = startBlock(r, type, node, level)
  if (writer !== undefined) yield* writer
  if (r.longDescriptions.length === start) return
  const descriptions = r.longDescriptions.splice(start)
  for (const blocks of descriptions) yield* contentBlocks(r, blocks, level)
}

export function dispatchBlocks(r: Render, nodes: readonly Node[], level: number): void {
  for (const node of nodes) writeBlock(r, node.type, node, level)
}

/** How many levels the suspended writers of one call stack hold, and how many levels one block can add at most. */
const STACKED_LEVELS = 128
const BLOCK_LEVELS = 8

/** C2-A-171: a chain of includes nests deeper than the call stack, so past each run of levels the blocks start on a new one. */
export function contentBlocks(r: Render, nodes: readonly Node[], level: number): BlockWriter {
  const writer = blockList(r, nodes, level)
  return level >= STACKED_LEVELS && level % STACKED_LEVELS < BLOCK_LEVELS ? unstacked(writer) : writer
}

function* unstacked(writer: BlockWriter): BlockWriter {
  yield { writer }
}

function* blockList(r: Render, nodes: readonly Node[], level: number): BlockWriter {
  for (const node of nodes) {
    if (node.type === 'footnote' && rendererOrigin(node) !== node) (r.noteBodies ??= []).push(node)
    yield* contentBlock(r, node.type, node, level)
  }
}

function container(name: string): (r: Render, node: Parent, level: number) => BlockWriter {
  return function* (r, node, level) {
    line(r, level, `<${name}${tag(r, node)}>`)
    yield* writeBody(r, node.children, level + 1)
    line(r, level, `</${name}>`)
  }
}

const BLOCKQUOTE = container('blockquote')

function* paragraph(r: Render, node: ParagraphNode, level: number): BlockWriter {
  if (onlyComments(node.children) || isSilenced(r, node)) return
  const bare = isBareImage(node)
  const children = bare ? node.children.map((child) => withParagraphAttributes(node, child)) : node.children
  const open = bare ? '' : paragraphOpen(r, node)
  const html = r.activeExtensions === undefined ? inlineHtml(r, children) : yield { content: children }
  line(r, level, bare ? html : paragraphHtml(r, node, open, html))
}

/** C2-H-020: the attributes and the `lang` of a block image's paragraph go on the image, as its first glued block. */
function withParagraphAttributes(paragraph: ParagraphNode, child: Inline): Inline {
  if (child.type !== 'image' || (paragraph.attrs === undefined && paragraph.lang === undefined)) return child
  const merged: ImageNode = { ...child, attrs: mergedAttrs(child.attrs ?? {}, paragraph.attrs ?? {}) }
  copyDestination(child, merged)
  const lang = child.lang ?? paragraph.lang
  if (lang !== undefined) merged.lang = lang
  return merged
}

/** C2-H-205: reports the raw blocks from `from` to `to`, which write nothing beside the one visible block of their quote. */
function dropRawBlocks(r: Render, blocks: readonly Node[], from: number, to: number, level: number): void {
  for (let at = from; at < to; at++) {
    const block = blocks[at]
    if (block?.type === 'raw_block' && block.format !== 'html') rawBlock(r, block, level)
  }
}

/** C2-H-006: a quote whose only visible child is one paragraph without a caption is written on one line. */
function* quote(r: Render, node: BlockQuoteNode, level: number): BlockWriter {
  const children = visibleBlocks(r, node.children)
  const visible = children.some((child) => child.type === 'raw_block')
    ? children.filter((child) => child.type !== 'raw_block' || child.format === 'html') : children
  const first = visible[0]
  if (visible.length === 1 && (isTextParagraph(first) || isIncludeParagraph(first))) {
    const blocks = expandedBlocks(node.children)
    const at = blocks.indexOf(first)
    const open = `<blockquote${tag(r, node)}>`
    dropRawBlocks(r, blocks, 0, at, level + 1)
    const content = isTextParagraph(first)
      ? paragraphHtml(r, first, paragraphOpen(r, first), yield { content: first.children }) : includeParagraph(r, first, false)
    dropRawBlocks(r, blocks, at + 1, blocks.length, level + 1)
    line(r, level, `${open}${content}</blockquote>`)
    return
  }
  yield* BLOCKQUOTE(r, node, level)
}

/** C2-H-030, C2-H-031: the attributes an ordered list derives from its marker. */
function orderedAttributes(marker: Marker): Pair[] {
  const structural: Pair[] = []
  if (marker.style !== undefined && ALPHA_STYLES.includes(marker.style)) structural.push(['type', marker.style])
  if (marker.start !== undefined && marker.start !== 1) structural.push(['start', String(marker.start)])
  if (marker.delimiter === ')') structural.push(['data-delim', ')'])
  return structural
}

function listParts(r: Render, node: ListNode): TagParts | undefined {
  const marker = node.marker
  const structural: Pair[] = marker.kind === 'ordered' ? orderedAttributes(marker) : []
  if (r.settings.roundtrip) {
    if (marker.kind === 'bullet' && marker.char !== undefined && marker.char !== '-') structural.push(['data-marker', marker.char])
    // C2-H-138: a one-item loose list carries neither, as C2-B-062 reads it as tight.
    if (node.spacing === 'tight') structural.push(['data-carve-tight', null])
    else if (node.children.length > 1) structural.push(['data-carve-loose', null])
  }
  const tasks = node.children.some((item) => item.task !== undefined)
  if (tasks) return { structural, base: ['task-list'] }
  return structural.length === 0 ? undefined : { structural }
}

function* list(r: Render, node: ListNode, level: number): BlockWriter {
  const name = node.marker.kind === 'ordered' ? 'ol' : 'ul'
  line(r, level, `<${name}${tag(r, node, listParts(r, node))}>`)
  for (const item of node.children) yield* listItem(r, item, level + 1, node.spacing === 'tight', node.marker.kind === 'bullet')
  line(r, level, `</${name}>`)
}

/** C2-H-032, C2-H-033: the opening tag of an item, with the box of a task item. */
function itemOpen(r: Render, node: ListItemNode, bullet: boolean): string {
  const task = node.task
  if (task === undefined) return `<li${tag(r, node)}>`
  const state: Pair[] = TASK_NO_STATE.includes(task.mark) ? [] : [['data-task-state', task.mark]]
  const checked = TASK_CHECKED.includes(task.mark) ? ' checked' : ''
  const beforeProfile = r.taskLabels?.get(rendererOrigin(node))
  const content = beforeProfile ?? taskText(node.children, r.document.extensions ?? [])
  const open = `<li${tag(r, node, { structural: state, base: ['task'],
    ...(bullet ? { style: 'list-style: none', styleFirst: true } : {}) })}>`
  const empty = trimWhiteSpace(content) === ''
  const fallback = r.settings.labels['task'] ?? 'Task'
  if (empty && (fallback === 'Task' || trimWhiteSpace(fallback) === '')) {
    return open + (checked ? '<input type="checkbox" checked disabled aria-label="Task"> '
      : '<input type="checkbox" disabled aria-label="Task"> ')
  }
  const label = escapeAttribute(empty ? fallback : content)
  return `${open}<input type="checkbox"${checked} disabled aria-label="${label}"> `
}

/** C2-H-007, C2-H-034, C2-H-035: the first paragraph stands on the line of `<li>`, bare in a tight list. */
function* listItem(r: Render, node: ListItemNode, level: number, tight: boolean, bullet: boolean): BlockWriter {
  const blocks = visibleBlocks(r, node.children)
  const first = blocks[0]
  let open = itemOpen(r, node, bullet)
  let rest = blocks
  if (isTextParagraph(first)) {
    // A bare paragraph has no element for attributes of its own, so one that carries any keeps its `<p>`, and so does
    // one that a following bare block image would join into its run (C2-H-018, C2-M-012).
    const next = blocks[1]
    const joins = next?.type === 'paragraph' && next.caption === undefined && isBareImage(next)
    const start = tight && !carriesAttributes(r, first) && !joins ? null : paragraphOpen(r, first)
    const html = r.activeExtensions === undefined ? inlineHtml(r, first.children) : yield { content: first.children }
    open += start === null ? bareParagraph(r, first, html) : paragraphHtml(r, first, start, html)
    rest = blocks.slice(1)
  } else if (isIncludeParagraph(first)) {
    open += includeParagraph(r, first, tight)
    rest = blocks.slice(1)
  }
  if (rest.length === 0) {
    line(r, level, `${open}</li>`)
    return
  }
  line(r, level, open)
  yield* contentBlocks(r, rest, level + 1)
  line(r, level, '</li>')
}

/** C2-H-040: a description with one visible block writes a paragraph bare, unless it carries attributes (C2-H-018). */
function* description(r: Render, node: DefinitionDescriptionNode, level: number): BlockWriter {
  const blocks = visibleBlocks(r, node.children)
  const first = blocks[0]
  if (blocks.length === 1 && isIncludeParagraph(first)) {
    line(r, level, `<dd${tag(r, node)}>${includeParagraph(r, first, true)}</dd>`)
    return
  }
  if (blocks.length <= 1 && (first === undefined || isTextParagraph(first))) {
    const open = `<dd${tag(r, node)}>`
    let text = ''
    if (first !== undefined) {
      const start = carriesAttributes(r, first) ? paragraphOpen(r, first) : null
      const html = yield { content: first.children }
      text = start === null ? bareParagraph(r, first, html) : paragraphHtml(r, first, start, html)
    }
    line(r, level, `${open}${text}</dd>`)
    return
  }
  line(r, level, `<dd${tag(r, node)}>`)
  yield* contentBlocks(r, blocks, level + 1)
  line(r, level, '</dd>')
}

/** C2-H-042, C2-H-157, C2-H-158: a div, and a directive that places nothing, are `<div>` with no name. */
function* div(r: Render, node: DivNode | DirectiveNode, level: number): BlockWriter {
  const base = node.type === 'directive' ? [node.kind] : NO_CLASSES
  const attrs = base.length === 0 && isPlain(r, node) ? '' : tag(r, node, { base, alignStyle: true })
  // C2-H-114: a div with no other attribute.
  line(r, level, `<div${attrs === '' && r.settings.roundtrip ? ' data-carve-div' : attrs}>`)
  const before = r.count
  if (node.title !== undefined || node.groupLabel !== undefined) yield* writeTitle(r, node, level + 1, null)
  yield* contentBlocks(r, node.children, level + 1)
  if (r.count === before) rawLine(r, '')
  line(r, level, '</div>')
}

function capitalized(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** C2-H-155: the title names the element, or else the `labels` string of the kind; an authored name stops both. */
function admonitionName(r: Render, node: AdmonitionNode, id: string | null): Pair[] {
  if (id !== null) return [['aria-labelledby', id]]
  if (hasAuthoredName(node)) return []
  const kind = capitalized(node.kind)
  const keys = { note: 'admonitionNote', tip: 'admonitionTip', warning: 'admonitionWarning', danger: 'admonitionDanger',
    info: 'admonitionInfo', success: 'admonitionSuccess', example: 'admonitionExample', quote: 'admonitionQuote' } as const
  return [['aria-label', r.settings.labels[keys[node.kind]] ?? kind]]
}

/** C2-H-154: an admonition is `<aside>` with the classes `admonition` and its kind. */
function* admonition(r: Render, node: AdmonitionNode, level: number): BlockWriter {
  const origin = rendererOrigin(node)
  const label = r.resolution.labelIds.get(origin) ?? null
  const later = deferredOutput(r)
  const id = label && later ? later.add(() => r.resolution.labelIds.get(origin) ?? label) : label
  line(r, level, `<aside${tag(r, node, { base: ['admonition', node.kind], generated: admonitionName(r, node, id) })}>`)
  const before = r.count
  yield* writeTitle(r, node, level + 1, id)
  yield* contentBlocks(r, node.children, level + 1)
  if (r.count === before) rawLine(r, '')
  line(r, level, '</aside>')
}

function* tablePanel(r: Render, node: TableNode, level: number): BlockWriter {
  line(r, level, `<figure${tag(r, node, { base: PANEL_CLASSES, bare: true })}>`)
  yield* contentBlock(r, node.type, node, level + 1)
  line(r, level, '</figure>')
}

function* figureGroup(r: Render, node: FigureGroupNode, level: number): BlockWriter {
  line(r, level, `<figure${tag(r, node, { base: GROUP_CLASSES })}>`)
  const before = r.count
  for (const child of node.children) {
    // C2-H-064, C2-A-084: each panel of a group, a captioned block or a table; a table keeps its caption and attributes (C2-H-061).
    if (isCaptionedBlock(child)) yield* captioned(r, child, level + 1, PANEL_CLASSES)
    else if (child.type === 'block_extension') yield* blockExtension(r, child, level + 1, PANEL_CLASSES)
    else if (child.type === 'table') yield* tablePanel(r, child, level + 1)
    else yield* contentBlock(r, child.type, child, level + 1)
  }
  const caption = node.caption
  if (caption !== undefined) yield* captionLine(r, caption, 'figcaption', level + 1)
  if (r.count === before) rawLine(r, '')
  line(r, level, '</figure>')
}

/**
 * C2-H-047, C2-H-048: the attributes go on `<pre>`, and an authored `title` key wins over the title of the opener.
 * `label`: the label of the opener, which `roundtrip` carries.
 */
function preHtml(r: Render, node: CodeBlockNode | RawBlockNode, language: string | undefined, title?: string, label?: string): string {
  const structural: Pair[] = []
  const authored = node.attrs?.keyValues?.some(([key]) => key.toLowerCase() === 'title') === true
  if (title !== undefined && !authored) structural.push(['title', title])
  if (r.settings.roundtrip && label !== undefined) structural.push(['data-carve-label', label])
  const code = language === undefined ? '<code>' : `<code class="language-${escapeAttribute(language)}">`
  return `<pre${tag(r, node, { structural })}>${code}${escapeText(node.value)}</code></pre>`
}

function codeBlock(r: Render, node: CodeBlockNode, level: number): void {
  // C2-H-048: a supplied tree may hold any inline title, which the attribute takes as plain text (C2-H-143).
  const title = node.title === undefined ? undefined : plainText(node.title)
  const defaultHtml = preHtml(r, node, node.syntax, title, node.groupLabel)
  const later = deferredOutput(r)
  const render = (): string => highlighted(r, node, defaultHtml)
  line(r, level, later ? later.add(render) : render())
}

function highlighted(r: Render, node: CodeBlockNode, defaultHtml: string): string {
  const html = r.settings.codeBlockRenderer?.(node, defaultHtml)
  // C2-H-207: a result that is neither text nor nothing refuses the render.
  if (html !== undefined && html !== null && typeof html !== 'string') {
    throw new CarveOptionError('codeBlockRenderer', 'returned a value that is neither text nor nothing')
  }
  return html ?? defaultHtml
}

/** C2-H-050, C2-H-053, C2-H-054, C2-H-134. */
function rawBlock(r: Render, node: RawBlockNode, level: number): void {
  if (node.format !== 'html') {
    loss(r, node, 'raw-format-dropped', `Dropped block raw format "${node.format}" while rendering HTML`)
    return
  }
  if (!r.settings.rawHtml) {
    r.rawEscaped = true
    line(r, level, preHtml(r, node, 'html'))
    return
  }
  RAW_WRITTEN.add(r.document)
  const value = node.value
  rawLine(r, value.endsWith('\n') ? value.slice(0, -1) : value)
}

/** C2-H-043: a line writes the spaces and tabs of its text nodes with their columns (see `verseText`). */
function* lineHtml(r: Render, node: LineNode): ContentWriter<string> {
  r.verse = true
  try {
    return yield { content: node.children }
  } finally {
    r.verse = false
  }
}

/** C2-H-043: a hard break that ends a line followed by a line of the same stanza writes nothing; the line end writes the `<br>`. */
function joinsNext(line: LineNode, next: LineBlockNode['children'][number] | undefined): boolean {
  return line.children.at(-1)?.type === 'hard_break' && next?.type === 'line' && next.children.length > 0
}

/** C2-H-043: one `<p>` per stanza, and every line break in it is `<br>`. */
function* lineBlock(r: Render, node: LineBlockNode, level: number): BlockWriter {
  const structural: Pair[] = r.settings.roundtrip ? [['data-carve-line-block', null]] : []
  line(r, level, `<div${tag(r, node, { last: [LINE_BLOCK_CLASS], structural, alignStyle: true })}>`)
  const before = r.count
  let stanza: string[] = []
  const flush = (): void => {
    if (stanza.length > 0) line(r, level + 1, `<p>${stanza.join('<br>\n')}</p>`)
    stanza = []
  }
  for (const [at, child] of node.children.entries()) {
    if (child.type === 'comment') continue
    if (child.children.length === 0) flush()
    else {
      const joins = joinsNext(child, node.children[at + 1])
      stanza.push(yield* lineHtml(r, joins ? { ...child, children: child.children.slice(0, -1) } : child))
    }
  }
  flush()
  if (r.count === before) rawLine(r, '')
  line(r, level, '</div>')
}

/** C2-H-133: an include directive that was not expanded is a paragraph that holds the directive as text, written as in C2-W-058. */
function* include(r: Render, node: IncludeNode, level: number): BlockWriter {
  const children = node.children
  if (children !== undefined) {
    yield* contentBlocks(r, children, level)
    return
  }
  const paragraph = includeParagraph(r, node, false)
  // C2-N-074, C2-H-165: its caption follows as one more paragraph of its plain text.
  const caption = node.caption?.children[0]
  const text = caption?.type === 'paragraph' ? degradedInlines(r, caption.children, false) : ''
  // C2-H-091: the backlinks of a note close the last paragraph.
  const back = r.backlinkHost === node ? r.backlinks : ''
  line(r, level, text === '' ? `${paragraph.slice(0, -'</p>'.length)}${back}</p>` : paragraph)
  if (text !== '') line(r, level, `<p>${text}${back}</p>`)
}

function* leafExtension(r: Render, node: LeafExtensionNode, level: number): BlockWriter {
  line(r, level, `<div${tag(r, node, { base: [`ext-${node.name}`] })}>${yield { content: node.children }}</div>`)
}
export const BLOCKS: BlockWriters = {
  comment: null, snippet_use: null,
  paragraph,
  *heading(r, node, level): BlockWriter {
    const { open, close } = headingTags(r, node, false)
    line(r, level, open + (yield { content: node.children }) + close)
  },
  block_quote: quote,
  list,
  definition_list: container('dl'),
  *definition_term(r, node, level): BlockWriter {
    line(r, level, `<dt${tag(r, node)}>${yield { content: node.children }}</dt>`)
  },
  definition_description: description,
  div,
  directive: div,
  admonition,
  figure_group: figureGroup,
  table,
  code_block: codeBlock,
  raw_block: rawBlock,
  line_block: lineBlock,
  // C2-H-046.
  thematic_break: (r, node, level) => line(r, level, `<hr${tag(r, node)}>`),
  include,
  // C2-H-142.
  section: container('section'),
  block_extension: blockExtension,
  leaf_extension: leafExtension,
  footnote: loseReservedNames,
} satisfies RequiredBlockWriters & BlockWriters
