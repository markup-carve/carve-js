// C2-B-067, C2-W-117: what the parse gives for blocks that the writer lost as nodes, so the texts in and behind them are
// still compared: a leaf without content takes no block, and what no term of a definition list opens is read as paragraphs.
import { pushAll } from './arrays.ts'
import {
  type Block, type CommentNode, type DefinitionDescriptionNode, type DefinitionListNode, type DefinitionTermNode, type Inline, isBreak,
  type Node, type ParagraphNode,
} from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'
import { contentLength, holdsOnlyLeftOut, isEmptyLeaf } from './write-leaf-end.ts'
import { lose, type RepairWriter } from './write-state.ts'

type Entry = DefinitionListNode['children'][number]

/** What a definition list is read as, and the nodes in it that its source loses for that. */
interface ReadForm {
  /** Null where the blocks depend on more than the paragraphs of the list. */
  readonly blocks: readonly Node[] | null
  readonly lost: readonly Node[]
  /** Whether every entry opens in the list and stays whole. */
  readonly keepsEntries: boolean
  /** Whether the list goes on behind line comments that a blank line takes out of a term. */
  readonly goesOn: boolean
}

/** Kept for all rounds of a writer: a repair settles only where it meets the same nodes again. */
interface ReadForms {
  readonly forms: Map<Node, ReadForm>
  readonly standIns: Set<Node>
}

const READ_FORMS = new WeakMap<object, ReadForms>()

/** The blocks that later lines are read into, so what follows them in the list is not known here. */
const CONTAINERS: ReadonlySet<string> = new Set(['list', 'block_quote', 'definition_list'])

function isLeftOut(c: Check, node: Node): boolean {
  if (node.type === 'paragraph') return holdsOnlyLeftOut(node.children) && braceBlock(node) === ''
  return (node.type === 'heading' || node.type === 'definition_term') && isEmptyLeaf(node.children) && c.w.lost.has(node)
}

/** Whether the first of `nodes` that writes anything is a soft break, so nothing stands before the line ending. */
function startsBlank(nodes: readonly Node[]): boolean {
  return nodes.find((node) => !isInvisible(node))?.type === 'soft_break'
}

/** The parts of `leaf` between its blank lines: a soft break behind a break is lost, and its line ending ends the block. */
function blankLineParts(leaf: readonly Inline[], lost: Node[]): Inline[][] {
  const parts: Inline[][] = [[]]
  const nodes = leaf.slice(0, contentLength(leaf))
  let before: Inline | undefined
  for (const node of nodes) {
    if (node.type !== 'soft_break' || !isBreak(before)) parts.at(-1)?.push(node)
    else {
      lost.push(node)
      if (parts.at(-1)?.length !== 0) parts.push([])
    }
    if (!isInvisible(node)) before = node
  }
  return parts.map((part) => part.slice(0, contentLength(part)))
}

function isInvisible(node: Node): boolean {
  return node.type === 'text' && node.value === ''
}

/** Takes the line comments from the start of `part`, which are blocks behind a blank line. */
function takeLeadingComments(part: Inline[]): CommentNode[] {
  const comments: CommentNode[] = []
  for (;;) {
    const at = part.findIndex((node) => !isInvisible(node))
    const node = part[at]
    if (node?.type !== 'comment' || node.form !== 'line') return comments
    comments.push(node)
    part.splice(0, at + 2)
  }
}

/** Whether `nodes` hold a soft break behind a break, which ends their block. */
function holdsBlankLine(nodes: readonly Inline[]): boolean {
  return nodes.filter((node) => !isInvisible(node)).some((node, at, { [at - 1]: before }) => node.type === 'soft_break' && isBreak(before))
}

/** The blocks that the writer writes of `holder`: a paragraph without children and an empty heading are left out. */
function writtenBlocks(holder: { children: readonly Block[] }): Block[] {
  return holder.children.filter((block) => block.type === 'heading' ? !isEmptyLeaf(block.children)
    : block.type !== 'paragraph' || block.children.length > 0)
}

/** Whether nothing stands on the line of the marker of `entry`, which opens an entry only with content (C2-B-067). */
function isUnformed(entry: DefinitionTermNode | DefinitionDescriptionNode): boolean {
  if (entry.type === 'definition_term') return startsBlank(entry.children)
  const [first] = writtenBlocks(entry)
  return first === undefined || (first.type === 'paragraph' && braceBlock(first) === '' &&
    (isEmptyLeaf(first.children) || startsBlank(first.children)))
}

/** What `entry` writes on the line of its marker. */
interface MarkerLine {
  /** What stands there before the content: quote marks or an attribute block. */
  readonly lead: string
  readonly content: readonly Inline[]
}

/** Null where that line is no text of a paragraph, or where a quote goes on in the next line, which opens it. */
function markerContent(entry: DefinitionTermNode | DefinitionDescriptionNode): MarkerLine | null {
  if (entry.type === 'definition_term') return { lead: '', content: entry.children }
  let [first] = writtenBlocks(entry)
  if (first === undefined) return { lead: '', content: [] }
  let lead = ''
  for (; first?.type === 'block_quote' && first.children.length === 1 && braceBlock(first) === ''; lead += ' >') first = first.children[0]
  if (first?.type !== 'paragraph') return null
  const block = braceBlock(first)
  if (lead !== '') return block !== '' || first.children.some((node) => isBreak(node)) ? null : { lead, content: first.children }
  // The content stands in the line below its attributes.
  return block === '' ? { lead, content: first.children } : { lead: ` ${block}`, content: [{ type: 'soft_break' }, ...first.children] }
}

/** Reads the entries of a list as entries while a term has opened it, and as the lines of paragraphs otherwise. */
class EntryReader {
  readonly blocks: Node[] = []
  readonly lost: Node[] = []
  private readonly list: DefinitionListNode
  private readonly standIns: Set<Node>
  /** The entries of the list that is open. */
  private entries: Entry[] | null = null
  goesOn = false
  private opened = false
  /** The lines of the paragraph that the next line goes on, and that paragraph where the tree has it. */
  private lines: Inline[] | null = null
  private owner: ParagraphNode | null = null

  constructor(list: DefinitionListNode, standIns: Set<Node>) {
    this.list = list
    this.standIns = standIns
  }

  private standIn<T extends Node>(node: T): T {
    this.standIns.add(node)
    return node
  }

  /** Reads one entry. Returns false where what it is read as is not known. */
  read(entry: Entry): boolean {
    if (this.entries !== null) return this.readInList(this.entries, entry)
    // A block that is a container takes the lines behind it.
    if (this.lines === null && CONTAINERS.has(this.blocks.at(-1)?.type ?? '')) return false
    if (entry.type === 'comment') {
      if (isInlineComment(entry)) this.commentLine(entry)
      else this.block(entry)
      return true
    }
    if (entry.type === 'definition_term' && this.lines === null && !isUnformed(entry)) {
      this.opened = true
      return this.readInList(this.entries = [], entry)
    }
    return this.readAsLine(entry)
  }

  private readInList(entries: Entry[], entry: Entry): boolean {
    if (entry.type === 'comment' || !isUnformed(entry)) {
      if (entry.type === 'definition_term') this.formedTerm(entries, entry)
      else entries.push(entry)
      return true
    }
    const above = entries.at(-1)
    if (above?.type === 'definition_description') return this.readLazily(entries, above, entry)
    if (above === undefined || (above.type === 'comment' && isInlineComment(above))) return false
    this.endList(entries)
    return this.readAsLine(entry)
  }

  /** C2-B-067: a line comment behind a blank line of `term` is an entry of the list, which only text ends. */
  private formedTerm(entries: Entry[], term: DefinitionTermNode): void {
    const [first = [], ...rest] = blankLineParts(term.children, this.lost)
    if (rest.every((part) => part.length === 0)) {
      entries.push(term)
      return
    }
    entries.push(this.standIn({ ...term, children: first }))
    while (rest[0] !== undefined) {
      const comments = takeLeadingComments(rest[0])
      // The lost comment has a block of its own in the parse.
      pushAll(entries, comments.map((comment) => this.standIn({ ...comment })))
      pushAll(this.lost, comments)
      if (rest[0].length > 0) break
      rest.shift()
    }
    this.goesOn ||= rest.length === 0
    if (rest.length === 0) return
    this.endList(entries)
    for (const part of rest) this.paragraph(part)
  }

  /** C2-B-024: a bare marker goes on the paragraph that ends the description `above`, and the list stays open. */
  private readLazily(entries: Entry[], above: DefinitionDescriptionNode, entry: DefinitionTermNode | DefinitionDescriptionNode): boolean {
    this.loseEntry(entry)
    const blocks = this.ownBlocks(entries, above)
    const lines = this.lastLines(blocks)
    if (lines === null) return false
    for (const part of this.markerLine(entry, lines)) {
      pushAll(blocks, takeLeadingComments(part))
      if (part.length > 0) blocks.push(this.standIn<ParagraphNode>({ type: 'paragraph', children: part }))
    }
    if (entry.type === 'definition_description') pushAll(blocks, writtenBlocks(entry).slice(1))
    return true
  }

  /** The children of `above`, the last of `nodes`, in an array that later markers can add to. */
  private ownBlocks<T extends Node>(nodes: T[], above: T & { children: Block[] }): Block[] {
    if (this.standIns.has(above)) return above.children
    const read = this.standIn({ ...above, children: writtenBlocks(above) })
    nodes[nodes.length - 1] = read
    return read.children
  }

  /** The lines of the paragraph that ends `blocks`, also at the end of quotes, where a lazy line can add to them. */
  private lastLines(blocks: Block[]): Inline[] | null {
    let list = blocks
    let last = list.at(-1)
    while (last?.type === 'block_quote') {
      list = this.ownBlocks<Block>(list, last)
      last = list.at(-1)
    }
    if (last?.type !== 'paragraph' || isEmptyLeaf(last.children)) return null
    if (this.standIns.has(last)) return last.children
    const lines = last.children.slice(0, contentLength(last.children))
    const attributes = this.attributeLine(last, lines)
    if (attributes !== null) list.splice(-1, 0, attributes)
    list[list.length - 1] = this.standIn<ParagraphNode>({ ...last, children: lines })
    return lines
  }

  /** A braced comment starts a paragraph, which the next entry goes on, or stands in the line below another one. */
  private commentLine(comment: CommentNode): void {
    this.lost.push(comment)
    if (this.lines === null || this.owner !== null || this.lines.at(-1)?.type !== 'comment') this.paragraph([comment])
    else this.lines.push(this.standIn({ type: 'soft_break' }), comment)
  }

  private readAsLine(entry: DefinitionTermNode | DefinitionDescriptionNode): boolean {
    if (this.opened) this.loseEntry(entry)
    if (markerContent(entry) === null) return false
    this.lines ??= []
    this.owner = null
    for (const part of this.markerLine(entry, this.lines)) this.paragraph(part)
    if (entry.type === 'definition_description') for (const child of writtenBlocks(entry).slice(1)) this.block(child)
    return true
  }

  /** The soft breaks at the end of its line are lost too: nothing of them stands in the source. */
  private loseEntry(entry: DefinitionTermNode | DefinitionDescriptionNode): void {
    const first = entry.type === 'definition_term' ? entry : writtenBlocks(entry)[0]
    this.lost.push(entry)
    if (first?.type !== 'definition_term' && first?.type !== 'paragraph') return
    pushAll(this.lost, first.children.slice(contentLength(first.children)).filter((node) => node.type === 'soft_break'))
  }

  /** Adds the marker of `entry` and the content behind it to `lines`. Returns the content behind its blank lines. */
  private markerLine(entry: DefinitionTermNode | DefinitionDescriptionNode, lines: Inline[]): Inline[][] {
    const { lead, content } = markerContent(entry) ?? { lead: '', content: [] }
    const [written = [], ...rest] = blankLineParts(content, this.lost)
    // A hard break at the end of the line above is its line ending.
    if (lines.length > 0 && lines.at(-1)?.type !== 'hard_break') lines.push(this.standIn({ type: 'soft_break' }))
    const marker = (entry.type === 'definition_term' ? '::' : ':') + lead
    lines.push(this.standIn({ type: 'text', value: written.length === 0 || startsBlank(written) ? marker : `${marker} ` }))
    pushAll(lines, written)
    return rest
  }

  /** Starts a paragraph of the lines `part`, which the next entry goes on. */
  private paragraph(part: Inline[]): void {
    this.close()
    pushAll(this.blocks, takeLeadingComments(part))
    if (part.length > 0) this.lines = part
  }

  private block(node: Node): void {
    this.close()
    if (node.type !== 'paragraph') this.blocks.push(node)
    else if (!isEmptyLeaf(node.children)) {
      const lines = node.children.slice(0, contentLength(node.children))
      const attributes = this.attributeLine(node, lines)
      if (attributes !== null) this.blocks.push(attributes)
      this.lines = lines
      this.owner = attributes === null ? node : null
    }
  }

  /** Takes the blank lines from the start of `lines` where they part them from the attributes of `paragraph`, a paragraph then. */
  private attributeLine(paragraph: ParagraphNode, lines: Inline[]): ParagraphNode | null {
    const block = startsBlank(lines) ? braceBlock(paragraph) : ''
    if (block === '') return null
    const text = lines.findIndex((node) => node.type !== 'soft_break' && !isInvisible(node))
    pushAll(this.lost, lines.splice(0, text).filter((node) => node.type === 'soft_break'))
    return this.standIn<ParagraphNode>({ type: 'paragraph', children: [this.standIn({ type: 'text', value: block })] })
  }

  private endList(entries: Entry[]): void {
    this.blocks.push(this.standIn({ ...this.list, children: entries }))
    this.entries = null
  }

  close(): void {
    if (this.entries !== null) this.endList(this.entries)
    if (this.lines !== null) this.blocks.push(this.owner ?? this.standIn({ type: 'paragraph', children: this.lines }))
    this.lines = null
    this.owner = null
  }
}

/** Whether `entry` is a comment that is read as an inline of a paragraph. */
function isInlineComment(entry: Entry): entry is CommentNode {
  return entry.type === 'comment' && entry.form !== 'line'
}

/** Whether every entry of `list` opens in it and stays whole. */
function keepsEntries(list: DefinitionListNode): boolean {
  if (firstEntry(list)?.type === 'comment') return false
  const entries = list.children.filter((entry) => entry.type !== 'comment' && !isEmptyTerm(entry))
  return entries[0]?.type === 'definition_term' && !entries.some((entry) => entry.type !== 'comment' && (isUnformed(entry) ||
    (entry.type === 'definition_term' && holdsBlankLine(entry.children))))
}

/** Whether the writer leaves `entry` out as a term without content. */
function isEmptyTerm(entry: Entry): boolean {
  return entry.type === 'definition_term' && isEmptyLeaf(entry.children)
}

function readForm(list: DefinitionListNode, standIns: Set<Node>): ReadForm {
  if (keepsEntries(list)) return { blocks: null, lost: [], keepsEntries: true, goesOn: false }
  const reader = new EntryReader(list, standIns)
  const known = list.children.filter((entry) => !isEmptyTerm(entry)).every((entry) => reader.read(entry))
  reader.close()
  const { blocks, lost, goesOn } = reader
  return known ? { blocks, lost, keepsEntries: false, goesOn } : { blocks: null, lost: [], keepsEntries: false, goesOn: false }
}

function listForm(w: object, list: DefinitionListNode): ReadForm {
  let kept = READ_FORMS.get(w)
  if (kept === undefined) READ_FORMS.set(w, kept = { forms: new Map(), standIns: new Set() })
  let form = kept.forms.get(list)
  if (form === undefined) kept.forms.set(list, form = readForm(list, kept.standIns))
  return form
}

/** The first entry that is written, past line comments. */
function firstEntry(list: DefinitionListNode): Entry | undefined {
  return list.children.find((entry) => (entry.type !== 'comment' || isInlineComment(entry)) && !isEmptyTerm(entry))
}

function startsWithTerm(list: DefinitionListNode): boolean {
  return firstEntry(list)?.type === 'definition_term'
}

/** C2-B-067: whether a term opens `list`. A description, or a marker with nothing behind it, reads back as a paragraph. */
function isOpened(list: DefinitionListNode): boolean {
  const first = firstEntry(list)
  return first?.type === 'definition_term' && !isUnformed(first)
}

/** C2-W-117: reports `list` where no term opens it, and each entry that is read as a line of a paragraph. */
export function loseUnreadEntries(w: RepairWriter, list: DefinitionListNode): void {
  const form = listForm(w, list)
  if (!isOpened(list) && (form.blocks !== null || !startsWithTerm(list))) lose(w, list, null)
  for (const node of form.lost) if (!w.lost.has(node)) lose(w, node, null)
}

/** Whether `blocks` hold a list with lost entries whose lines are read as blocks that its form may not give. */
export function holdsUnknownForm(c: Check, blocks: readonly Node[]): boolean {
  return c.w.lost.size > 0 && blocks.some((node) => {
    if (node.type !== 'definition_list' || node.children.length === 0) return false
    const form = listForm(c.w, node)
    return form.goesOn || (form.blocks === null && !form.keepsEntries)
  })
}

/** Whether a lost list is read as more than the text of its paragraphs: as other blocks, or with a comment in a line. */
function isMixed(form: ReadForm): boolean {
  return !form.keepsEntries && (form.blocks === null || form.lost.some((node) => node.type === 'comment'))
}

/** `blocks` as the parse meets them. */
export function readBlocks(c: Check, blocks: readonly Node[]): readonly Node[] {
  if (c.w.lost.size === 0) return blocks
  if (blocks.some((node) => node.type === 'definition_list' && isMixed(listForm(c.w, node)))) c.settlesByText = true
  if (!blocks.some((node) => node.type === 'definition_list' || isLeftOut(c, node))) return blocks
  return blocks.flatMap((node) => {
    if (isLeftOut(c, node)) return []
    return node.type === 'definition_list' ? listForm(c.w, node).blocks ?? [node] : [node]
  })
}

/** Takes back what the comparison asked of the nodes that stand in for a lost list, which is reported already. */
export function dropStandIns(c: Check): void {
  const standIns = READ_FORMS.get(c.w)?.standIns
  if (standIns === undefined || standIns.size === 0) return
  c.losses = c.losses.filter(([node]) => !standIns.has(node))
  c.escapes = c.escapes.filter(([node]) => !standIns.has(node))
  c.forms = c.forms.filter((node) => !standIns.has(node))
}
