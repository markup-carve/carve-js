// Builds the djot.js tree from its event stream: `parse` of djot.js 0.3.2, except that a repeated heading does not search
// its id suffix from 1 again. That search is local to `parse`, so no patch reaches it (carve-js#6153).
import { isBlock, isInline, parseEvents } from '@markup-carve/djot-importer'
import type { Alignment, AstNode, Attributes, Doc, OrderedListStyle, Pos, SmartPunctuationType,
  SourceLoc } from '@markup-carve/djot-importer'
import { ImportInputError } from './kit.ts'
import { LineEnds, withLineEnds } from './djot-line-ends.ts'
import { type BuilderNode as Node, type BlockNode, type CaptionNode, type DocNode, type FootnoteNode, type InlineNode,
  type ItemNode, type ReferenceNode } from './djot-builder-node.ts'
interface Data {
  key?: string
  value?: string
  level?: number
  headinglevel?: number
  isimage?: boolean
  styles?: readonly string[]
  blanklines?: boolean
  pendingItem?: boolean
  tight?: boolean
  firstMarker?: string
  definitionList?: boolean
  checkbox?: 'checked' | 'unchecked'
  isDiv?: boolean
  aligns?: Alignment[]
  format?: string
  lang?: string
  label?: string
  captionStart?: number
  codeStart?: number
}
interface Container {
  children: Node[]
  data: Data
  pos: Pos | undefined
  attributes: Attributes | undefined
  autoAttributes?: Attributes | undefined
}
type Context = 'normal' | 'verbatim' | 'literal'
type Handler = (tree: Tree, start: number, end: number, pos: Pos | undefined, suffixes: readonly string[]) => void
type PairedName = (typeof INLINE_PAIRS)[number] | (typeof BLOCK_PAIRS)[number] |
  (typeof VERBATIM)[number] | (typeof LITERALS)[number] |
  'para' | 'destination' | 'reference' | 'reference_definition' | 'attributes' | 'block_attributes' |
  'heading' | 'list' | 'list_item' | 'table' | 'row' | 'cell' | 'caption' | 'footnote' | 'code_block'
type EventName = `+${PairedName}` | `-${PairedName}` | (typeof BREAKS)[number] | SmartPunctuationType |
  'str' | 'escape' | 'non_breaking_space' | 'symb' | 'footnote_reference' | 'raw_format' |
  'reference_key' | 'reference_value' | 'class' | 'id' | 'key' | 'value' |
  'checkbox_checked' | 'checkbox_unchecked' | 'blankline' |
  'note_label' | 'code_language' | 'thematic_break' | `separator_${Alignment}` |
  '+linktext' | '-linktext' | '+imagetext' | '-imagetext' | MarkerName | 'attr_space' | 'comment'
type MarkerName = 'attr_class_marker' | 'attr_equal_marker' | 'attr_id_marker' | 'attr_quote_marker' |
  'has_close_marker' | 'has_open_marker' | 'image_marker' | 'open_marker'

// Djot's category guards inspect only `tag`. Builder nodes allow explicit undefined positions while being assembled.
const isInlineNode = (node: Node): node is InlineNode => isInline(node as AstNode)
const isBlockNode = (node: Node): node is BlockNode =>
  node.tag !== 'reference' && node.tag !== 'footnote' && isBlock(node as AstNode)

function childrenOf<T extends Node>(children: Node[], guard: (node: Node) => node is T): T[] {
  if (!children.every(guard)) throw new Error('Djot event children do not match their container')
  return children
}

function childrenWithTag<T extends Node['tag']>(children: Node[], tag: T): Extract<Node, { tag: T }>[] {
  if (!children.every((node): node is Extract<Node, { tag: T }> => node.tag === tag)) {
    throw new Error(`Djot event children are not ${tag}`)
  }
  return children
}

const inlineChildren = (children: Node[]): InlineNode[] => childrenOf(children, isInlineNode)
const blockChildren = (children: Node[]): BlockNode[] => childrenOf(children, isBlockNode)

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }

function romanToNumber(text: string): number {
  let total = 0
  let previous = 0
  for (let at = text.length - 1; at >= 0; at--) {
    const digit = ROMAN[text.charAt(at).toLowerCase()]
    if (digit === undefined) throw new Error(`Encountered bad character in roman numeral ${text}`)
    total += digit < previous ? -digit : digit
    previous = digit
  }
  return total
}

function listStart(marker: string, style: string): number | undefined {
  const text = marker.replace(/[().]/gu, '')
  switch (style.replace(/[().]/gu, '')) {
    case '1': return Number.parseInt(text, 10)
    case 'A': return text.charCodeAt(0) - 64
    case 'a': return text.charCodeAt(0) - 96
    case 'I':
    case 'i': return romanToNumber(text)
    default: return undefined
  }
}

function addStringContent(node: Node | Container, buffer: string[]): void {
  if ('text' in node && node.text !== undefined) buffer.push(node.text)
  else if ('tag' in node && (node.tag === 'soft_break' || node.tag === 'hard_break')) buffer.push('\n')
  else if ('children' in node) for (const child of node.children) addStringContent(child, buffer)
}

function stringContent(node: Container): string {
  const buffer: string[] = []
  addStringContent(node, buffer)
  return buffer.join('')
}

const normalizeLabel = (label: string): string => label.trim().replace(/[ \t\r\n]+/gu, ' ')
const trimVerbatim = (text: string): string => text.replace(/^ `/u, '`').replace(/` $/u, '`')

/** The attribute `__proto__`, which djot.js's renderer loses on its plain objects; no Djot key or escaped value holds `<`. */
export const PROTO_ATTRIBUTE = '<__proto__'

/** Later attributes replace earlier ones; classes add up. */
function mergeAttributes(target: Attributes, from: Attributes): void {
  for (const key in from) target[key] = key === 'class' && target[key] ? `${target[key]} ${from[key]!}` : from[key]!
}

class Tree {
  readonly input: string
  readonly importMode: boolean
  context: Context = 'normal'
  accumulated = ''
  listDepth = 0
  readonly containers: Container[] = [{ children: [], data: { headinglevel: 0 }, attributes: undefined,
    pos: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 0, offset: 0 } } }]
  readonly references: Record<string, ReferenceNode>
  readonly autoReferences: Record<string, ReferenceNode>
  readonly footnotes: Record<string, FootnoteNode>
  readonly identifiers: Record<string, boolean>
  readonly blockAttributes: Attributes
  private readonly suffixes = new Map<string, number>()
  private readonly lineStarts: number[] | undefined
  private readonly inherits: boolean

  constructor(input: string, positioned: boolean, inherits: boolean) {
    this.input = input
    this.inherits = inherits
    this.importMode = !inherits
    this.references = this.record()
    this.autoReferences = this.record()
    this.footnotes = this.record()
    this.identifiers = this.record()
    this.blockAttributes = this.record()
    if (!positioned) return
    this.lineStarts = [-1]
    for (let at = input.indexOf('\n'); at >= 0; at = input.indexOf('\n', at + 1)) this.lineStarts.push(at)
  }

  /** A map keyed by document text. */
  record<T>(): Record<string, T> {
    return this.inherits ? {} : Object.create(null) as Record<string, T>
  }

  attributeKey(key: string): string { return key === '__proto__' && !this.inherits ? PROTO_ATTRIBUTE : key }

  location(offset: number): SourceLoc {
    const starts = this.lineStarts!
    let low = 0
    let high = starts.length
    while (high - low > 1) {
      const middle = (low + high) >>> 1
      if (starts[middle]! > offset) high = middle
      else low = middle
    }
    return { line: low + 1, col: offset - starts[low]!, offset }
  }

  range(start: number, end: number): Pos | undefined {
    return this.lineStarts === undefined ? undefined : { start: this.location(start), end: this.location(end) }
  }

  slice(start: number, end: number): string { return this.input.substring(start, end + 1) }
  top(): Container { return this.containers.at(-1)! }
  tip(): Node | Container { return this.top().children.at(-1) ?? this.top() }
  add(node: Node): void { this.top().children.push(node) }

  takeBlockAttributes(holder: { attributes?: Attributes | undefined }): void {
    for (const key in this.blockAttributes) {
      holder.attributes ??= this.record()
      holder.attributes[key] = this.blockAttributes[key]!
      delete this.blockAttributes[key]
    }
  }

  push(pos: Pos | undefined): Container {
    const container: Container = { children: [], data: {}, pos, attributes: undefined }
    this.takeBlockAttributes(container)
    this.containers.push(container)
    return container
  }

  pop(pos: Pos | undefined): Container {
    const node = this.containers.pop()!
    if (pos !== undefined && node.pos !== undefined) node.pos = { start: node.pos.start, end: pos.end }
    return node
  }

  endText(): string {
    const text = this.accumulated
    this.context = 'normal'
    this.accumulated = ''
    return text
  }

  /** Ids are only ever added, so a suffix below the last one given for `base` is never free again. */
  uniqueIdentifier(text: string): string {
    const base = text.replace(/[\]\[~!@#$%^&*(){}`,.<>\\|=+/?\s]+/gu, ' ').trim().replace(/ +/gu, '-')
    let suffix = this.suffixes.get(base) ?? 0
    let id = suffix === 0 ? base : `${base || 's'}-${suffix}`
    while (id === '' || this.identifiers[id]) id = `${base || 's'}-${++suffix}`
    this.suffixes.set(base, suffix)
    return id
  }

  closeSection(pos: Pos | undefined): void {
    const { children, attributes, autoAttributes, pos: range } = this.pop(pos)
    this.add({ tag: 'section', children: blockChildren(children), attributes, autoAttributes, pos: range })
  }

  /** The list open here or around the open item. */
  list(): Container | undefined {
    const top = this.top()
    if (top.data.tight !== undefined) return top
    const parent = this.containers.at(-2)
    return parent?.data.tight === undefined ? undefined : parent
  }

  /** A blank line inside a list makes it loose unless the list, or the item, ends there. */
  trackTight(annot: string): void {
    const list = this.list()
    if (list === undefined) return
    if (list.data.pendingItem === true) {
      // djot.js: a list opening the item clears the blank lines before it; any other event, an empty item's end included, loosens.
      list.data.pendingItem = false
      if (annot !== '+list') list.data.tight = false
    }
    if (annot === '+list_item' && list.data.blanklines === true) {
      list.data.pendingItem = true
      list.data.blanklines = false
    }
    if (!/^[+-]list/u.test(annot) && list.data.blanklines === true) list.data.tight = false
    if (!/^[-+]list_item$/u.test(annot)) list.data.blanklines = false
  }

  handle(event: { startpos: number, endpos: number, annot: string }): void {
    const bar = event.annot.indexOf('|')
    const annot = bar < 0 ? event.annot : event.annot.slice(0, bar)
    const suffixes = bar < 0 ? [] : event.annot.slice(bar + 1).split('|')
    if (this.listDepth > 0 && annot !== 'blankline') this.trackTight(annot)
    const handler = HANDLERS.get(annot)
    if (handler === undefined) throw new Error(`Unknown Djot event: ${annot}`)
    handler?.(this, event.startpos, event.endpos, this.range(event.startpos, event.endpos), suffixes)
  }

  finish(last: number): Doc {
    const end = this.range(last, last)
    while (this.top().data.headinglevel! > 0) this.closeSection(end)
    const { children, attributes } = this.containers[0]!
    const doc: DocNode = { tag: 'doc', references: this.references, autoReferences: this.autoReferences,
      footnotes: this.footnotes, children: blockChildren(children) }
    if (attributes !== undefined) doc.attributes = attributes
    return doc as Doc
  }
}

const HANDLERS = new Map<string, Handler | null>()
const on = (annot: EventName, handler: Handler | null): void => { HANDLERS.set(annot, handler) }
const open: Handler = (tree, _start, _end, pos) => { tree.push(pos) }

on('-linktext', null)
on('-imagetext', null)
on('attr_space', null)
on('comment', null)
const MARKERS: readonly MarkerName[] = ['attr_class_marker', 'attr_equal_marker', 'attr_id_marker',
  'attr_quote_marker', 'has_close_marker', 'has_open_marker', 'image_marker', 'open_marker']
for (const marker of MARKERS) on(marker, null)

const INLINE_PAIRS = ['emph', 'strong', 'span', 'mark', 'superscript', 'subscript', 'delete',
  'insert', 'double_quoted', 'single_quoted'] satisfies readonly AstNode['tag'][]
for (const tag of INLINE_PAIRS) {
  on(`+${tag}`, open)
  on(`-${tag}`, (tree, _start, _end, pos) => {
    const node = tree.pop(pos)
    tree.add({ tag, children: inlineChildren(node.children), pos: node.pos })
  })
}

const BLOCK_PAIRS = ['block_quote', 'div'] satisfies readonly AstNode['tag'][]
for (const tag of BLOCK_PAIRS) {
  on(`+${tag}`, tag === 'div' ? (tree, _start, _end, pos) => { tree.push(pos).data.isDiv = true } : open)
  on(`-${tag}`, (tree, _start, _end, pos) => {
    const { children, attributes, autoAttributes, pos: range } = tree.pop(pos)
    tree.add({ tag, children: blockChildren(children), attributes, autoAttributes, pos: range })
  })
}

on('+para', open)
on('-para', (tree, _start, _end, pos) => {
  const node = tree.pop(pos)
  tree.add({ tag: 'para', children: inlineChildren(node.children), attributes: node.attributes, pos: node.pos })
})

// Text

on('str', (tree, start, end, pos) => {
  const text = tree.slice(start, end)
  if (tree.context === 'normal') tree.add({ tag: 'str', text, pos })
  else tree.accumulated += text
})

const BREAKS = ['soft_break', 'hard_break'] satisfies readonly AstNode['tag'][]
for (const tag of BREAKS) {
  on(tag, (tree, _start, _end, pos) => {
    if (tree.context === 'normal') tree.add({ tag, pos })
    else tree.accumulated += '\n'
  })
}

on('escape', tree => { if (tree.context === 'verbatim') tree.accumulated += '\\' })

on('non_breaking_space', (tree, _start, _end, pos) => {
  if (tree.context === 'verbatim') tree.accumulated += '\\ '
  else tree.add({ tag: 'non_breaking_space', pos })
})

on('symb', (tree, start, end, pos) => {
  if (tree.context === 'normal') tree.add({ tag: 'symb', alias: tree.input.substring(start + 1, end), pos })
  else tree.accumulated += tree.slice(start, end)
})

on('footnote_reference', (tree, start, end, pos) => {
  tree.add({ tag: 'footnote_reference', text: normalizeLabel(tree.input.substring(start + 2, end)), pos })
})

for (const [type, text] of [['left_single_quote', '\''], ['right_single_quote', '\''], ['left_double_quote', '"'],
  ['right_double_quote', '"'], ['ellipses', '...'], ['en_dash', '--'], ['em_dash', '---']] as const) {
  on(type, (tree, _start, _end, pos) => { tree.add({ tag: 'smart_punctuation', type, text, pos }) })
}

const VERBATIM = ['verbatim', 'display_math', 'inline_math'] satisfies readonly AstNode['tag'][]
for (const tag of VERBATIM) {
  on(`+${tag}`, (tree, _start, _end, pos) => {
    tree.context = 'verbatim'
    tree.push(pos)
  })
  on(`-${tag}`, (tree, _start, _end, pos) => {
    const node = tree.pop(pos)
    tree.add({ tag, text: trimVerbatim(tree.endText()), pos: node.pos })
  })
}

const LITERALS = ['url', 'email'] satisfies readonly AstNode['tag'][]
for (const tag of LITERALS) {
  on(`+${tag}`, (tree, _start, _end, pos) => {
    tree.context = 'literal'
    tree.push(pos)
  })
  on(`-${tag}`, (tree, _start, _end, pos) => {
    const node = tree.pop(pos)
    tree.add({ tag, text: tree.endText().replace(/[\r\n]/gu, ''), pos: node.pos })
  })
}

on('raw_format', (tree, start, end) => {
  const format = tree.slice(start, end).replace(/^\{?=/u, '').replace(/\}$/u, '')
  const top = tree.top()
  if (tree.context === 'verbatim') { top.data.format = format; return }
  const tip = top.children.at(-1)
  if (tip?.tag !== 'verbatim') throw new Error('raw_format is not after verbatim or code_block.')
  top.children[top.children.length - 1] = { ...tip, tag: 'raw_inline', format }
})

// Links and images: the text container stays open until the destination or the reference ends.

on('+linktext', (tree, _start, _end, pos) => { tree.push(pos).data.isimage = false })
on('+imagetext', (tree, _start, _end, pos) => { tree.push(pos).data.isimage = true })
on('+destination', tree => { tree.context = 'literal' })
on('+reference', tree => { tree.context = 'literal' })
on('-destination', (tree, _start, _end, pos) => {
  const node = tree.pop(pos)
  tree.add({ tag: node.data.isimage === true ? 'image' : 'link', destination: tree.endText().replace(/[\r\n]/gu, ''),
    children: inlineChildren(node.children), pos: node.pos })
})
on('-reference', (tree, _start, _end, pos) => {
  const node = tree.pop(pos)
  tree.add({ tag: node.data.isimage === true ? 'image' : 'link',
    reference: normalizeLabel(tree.endText() || stringContent(node)), children: inlineChildren(node.children), pos: node.pos })
})

on('+reference_definition', open)
on('-reference_definition', (tree, _start, _end, pos) => {
  const { data, attributes, pos: range } = tree.pop(pos)
  const label = normalizeLabel(data.key!)
  if (data.key) tree.references[label] = { tag: 'reference', label, destination: data.value || '', attributes, pos: range }
})
on('reference_key', (tree, start, end) => {
  const { data } = tree.top()
  data.key = tree.input.substring(start + 1, end)
  data.value = ''
})
on('reference_value', (tree, start, end) => {
  const { data } = tree.top()
  data.value = `${data.value!}${tree.slice(start, end)}`
})

// Attributes

on('+attributes', open)
on('+block_attributes', open)

/** Inline attributes go to the bare word before them, which is first split off its text. */
function splitLastWord(tree: Tree, tip: Extract<Node, { tag: 'str' }>): boolean {
  const word = /[^\s]+$/u.exec(tip.text)
  if (word === null) return false
  if (word.index === 0) return true
  const length = word[0].length
  let pos: Pos | undefined
  if (tip.pos !== undefined) {
    const { line, col, offset } = tip.pos.end
    pos = { start: { line, col: col - length + 1, offset: offset - length + 1 }, end: tip.pos.end }
    tip.pos.end = { line, col: col - length, offset: offset - length }
  }
  tip.text = tip.text.substring(0, word.index)
  tree.add({ tag: 'str', text: word[0], pos })
  return true
}

on('-attributes', (tree, _start, _end, pos) => {
  const { attributes } = tree.pop(pos)
  if (attributes === undefined) return
  if (attributes['id']) tree.identifiers[attributes['id']] = true
  const tip = tree.top().children.at(-1)
  if (tip === undefined || (tip.tag === 'str' && !splitLastWord(tree, tip))) return
  mergeAttributes(tree.top().children.at(-1)!.attributes ??= tree.record(), attributes)
})

on('-block_attributes', (tree, _start, _end, pos) => {
  const { attributes } = tree.pop(pos)
  if (attributes === undefined) return
  if (attributes['id']) tree.identifiers[attributes['id']] = true
  mergeAttributes(tree.blockAttributes, attributes)
})

on('class', (tree, start, end) => {
  const top = tree.top()
  const attributes = top.attributes ??= tree.record()
  const name = tree.slice(start, end)
  attributes['class'] = tree.importMode && top.data.isDiv && attributes['class'] ? `${name} ${attributes['class']}`
    : attributes['class'] ? `${attributes['class']} ${name}` : name
})
on('id', (tree, start, end) => { (tree.top().attributes ??= tree.record())['id'] = tree.slice(start, end) })
on('key', (tree, start, end) => {
  const top = tree.top()
  top.data.key = tree.attributeKey(tree.slice(start, end))
  ;(top.attributes ??= tree.record())[top.data.key] = ''
})
on('value', (tree, start, end) => {
  const { data, attributes } = tree.top()
  if (!data.key) throw new Error('Encountered value without key')
  attributes![data.key] += tree.slice(start, end).replace(/[ \r\n]+/gu, ' ').replace(/\\([.,\\/#!$%^&*;:{}=\-_`~+[\]()'"?|])/gu, '$1')
})

// Headings and sections

on('+heading', (tree, start, end, pos) => { tree.push(pos).data.level = 1 + end - start })

function identifyHeading(tree: Tree, node: Container): void {
  const text = stringContent(node).trim()
  let id = node.attributes?.['id']
  if (!id) {
    id = tree.uniqueIdentifier(text)
    node.autoAttributes = { id }
    tree.identifiers[id] = true
  }
  const label = normalizeLabel(text)
  if (!tree.references[label] && !tree.autoReferences[label]) {
    tree.autoReferences[label] = { tag: 'reference', label, destination: `#${id}` }
  }
}

/** A heading of the document or of a section opens its own section, which takes its id. */
function openSection(tree: Tree, node: Container, pos: Pos | undefined): void {
  const level = node.data.level!
  if (tree.top().data.headinglevel === undefined) return
  while (tree.top().data.headinglevel! >= level) tree.closeSection(pos)
  const section = tree.push(node.pos)
  section.data.headinglevel = level
  if (node.autoAttributes !== undefined) {
    section.autoAttributes = node.autoAttributes
    delete node.autoAttributes
  }
  if (node.attributes?.['id']) {
    section.attributes = node.attributes
    node.attributes = undefined
  }
}

on('-heading', (tree, _start, _end, pos) => {
  const node = tree.pop(pos)
  const level = node.data.level
  if (level === undefined) throw new Error('Djot heading has no level')
  identifyHeading(tree, node)
  openSection(tree, node, pos)
  tree.add({ tag: 'heading', level, children: inlineChildren(node.children), attributes: node.attributes,
    autoAttributes: node.autoAttributes, pos: node.pos })
})

// Lists

on('+list', (tree, _start, _end, pos, suffixes) => {
  Object.assign(tree.push(pos).data, { styles: suffixes, blanklines: false, tight: true })
  tree.listDepth++
})

function orderedStyle(style: string): style is OrderedListStyle {
  return /^(?:[1aAiI][.)]|\([1aAiI]\))$/u.test(style)
}

function listFields(data: Data, style: string, children: Node[]): Node {
  const tight = data.tight
  if (tight === undefined) throw new Error('Djot list has no tightness')
  if (style === ':') return { tag: 'definition_list', children: childrenWithTag(children, 'definition_list_item') }
  if (style === 'X') return { tag: 'task_list', tight, children: childrenWithTag(children, 'task_list_item') }
  if (style === '+' || style === '*' || style === '-') {
    return { tag: 'bullet_list', tight, style, children: childrenWithTag(children, 'list_item') }
  }
  if (!orderedStyle(style)) throw new Error(`Unknown Djot list style: ${style}`)
  return { tag: 'ordered_list', style, start: listStart(data.firstMarker!, style), tight,
    children: childrenWithTag(children, 'list_item') }
}

on('-list', (tree, _start, _end, pos) => {
  const { data, children, attributes, autoAttributes, pos: range } = tree.pop(pos)
  const style = data.styles![0]
  if (!style) throw new Error('No style defined for list')
  tree.add({ ...listFields(data, style, children), attributes, autoAttributes, pos: range })
  tree.listDepth--
})

on('+list_item', (tree, start, end, pos, suffixes) => {
  const { data } = tree.top()
  if (suffixes.length < data.styles!.length) data.styles = suffixes
  data.firstMarker ||= tree.slice(start, end)
  const item = tree.push(pos)
  if (suffixes.length === 1 && suffixes[0] === ':') item.data.definitionList = true
})

function itemFields(data: Data, children: Node[]): ItemNode {
  if (data.definitionList === true) {
    const first = children[0]
    const termChildren = first?.tag === 'para' ? first.children : []
    if (first?.tag === 'para') children.shift()
    const term: Extract<Node, { tag: 'term' }> = { tag: 'term', children: termChildren }
    return { tag: 'definition_list_item', children: [term, { tag: 'definition', children: blockChildren(children) }] }
  }
  return data.checkbox === undefined ? { tag: 'list_item', children: blockChildren(children) }
    : { tag: 'task_list_item', children: blockChildren(children), checkbox: data.checkbox }
}

on('-list_item', (tree, _start, _end, pos) => {
  const { data, children, attributes, autoAttributes, pos: range } = tree.pop(pos)
  tree.add({ ...itemFields(data, children), attributes, autoAttributes, pos: range })
})
on('checkbox_checked', tree => { tree.top().data.checkbox = 'checked' })
on('checkbox_unchecked', tree => { tree.top().data.checkbox = 'unchecked' })

on('blankline', tree => {
  const list = tree.list()
  if (list !== undefined) list.data.blanklines = true
})

// Tables

on('+table', (tree, _start, _end, pos) => { tree.push(pos).data.aligns = [] })
on('+row', (tree, _start, _end, pos) => { tree.push(pos).data.aligns = [] })
on('+cell', open)
on('+caption', (tree, start, _end, pos) => { tree.push(pos).data.captionStart = start })
on('-table', (tree, _start, _end, pos) => {
  const { children, attributes, autoAttributes, pos: range } = tree.pop(pos)
  const first = children[0]
  const caption: CaptionNode = first?.tag === 'caption' ? first : { tag: 'caption', children: [] }
  const rows = childrenWithTag(first?.tag === 'caption' ? children.slice(1) : children, 'row')
  tree.add({ tag: 'table', children: [caption, ...rows], attributes, autoAttributes, pos: range })
})

/** A row without cells is a separator line: the row before it becomes a header and the later rows take its alignment. */
function separatorLine(tree: Tree, aligns: Alignment[]): void {
  tree.top().data.aligns = aligns
  const row = tree.top().children.at(-1)
  if (row?.tag !== 'row') return
  row.head = true
  row.children.forEach((cell, index) => {
    if (cell.tag !== 'cell') throw new Error('Djot row contains a non-cell')
    cell.head = true
    cell.align = aligns[index] || 'default'
  })
}

on('-row', (tree, _start, _end, pos) => {
  const { data, children, attributes, autoAttributes, pos: range } = tree.pop(pos)
  if (children.length === 0) { separatorLine(tree, data.aligns!); return }
  children.forEach((cell, index) => {
    if (cell.tag !== 'cell') throw new Error('Djot row contains a non-cell')
    cell.align = tree.top().data.aligns![index] || 'default'
  })
  tree.add({ tag: 'row', children: childrenWithTag(children, 'cell'), head: false,
    attributes, autoAttributes, pos: range })
})
const ALIGNS = ['default', 'left', 'right', 'center'] satisfies readonly Alignment[]
for (const align of ALIGNS) {
  on(`separator_${align}`, tree => { tree.top().data.aligns!.push(align) })
}
on('-cell', (tree, _start, _end, pos) => {
  const { children, attributes, autoAttributes, pos: range } = tree.pop(pos)
  tree.add({ tag: 'cell', children: inlineChildren(children), head: false, align: 'default',
    attributes, autoAttributes, pos: range })
})
function upstreamCaption(tree: Tree, node: Container): void {
  const tip = tree.tip()
  if ('tag' in tip && tip.tag === 'table' && tip.children?.[0]?.tag === 'caption') {
    tip.children[0] = { tag: 'caption', children: inlineChildren(node.children), attributes: node.attributes,
      autoAttributes: node.autoAttributes, pos: node.pos }
  }
}

function importCaption(tree: Tree, node: Container): void {
  const tip = tree.tip()
  if ('tag' in tip && tip.tag === 'table' && tip.children?.[0]?.tag === 'caption' &&
      tip.children[0].children?.length === 0) {
    tip.children[0] = { tag: 'caption', children: inlineChildren(node.children), attributes: node.attributes,
      autoAttributes: node.autoAttributes, pos: node.pos }
    return
  }
  // Djot calls every `^ ` line a caption, even without a table. Its text is an
  // ordinary paragraph then; the marker was outside the caption's inline events.
  const content = node.data.captionStart!
  const lineStart = tree.input.lastIndexOf('\n', content - 1) + 1
  const marker = /\^[ \t]*$/u.exec(tree.input.slice(lineStart, content))?.[0] ?? '^ '
  tree.add({ tag: 'para', children: [{ tag: 'str', text: marker }, ...inlineChildren(node.children)],
    attributes: node.attributes, autoAttributes: node.autoAttributes, pos: node.pos })
}

on('-caption', (tree, _start, _end, pos) => {
  const node = tree.pop(pos)
  if (tree.importMode) importCaption(tree, node)
  else upstreamCaption(tree, node)
})

// Notes and code blocks

on('+footnote', open)
on('-footnote', (tree, _start, _end, pos) => {
  const { data, children, attributes, autoAttributes, pos: range } = tree.pop(pos)
  if (!data.label) return
  const label = normalizeLabel(data.label)
  tree.footnotes[label] = { tag: 'footnote', label, children: blockChildren(children), attributes, autoAttributes, pos: range }
})
on('note_label', (tree, start, end) => { tree.top().data.label = tree.slice(start, end) })

on('+code_block', (tree, _start, _end, pos) => {
  tree.push(pos).data.codeStart = _start
  tree.context = 'verbatim'
})
on('-code_block', (tree, start, end, pos) => {
  const { data, attributes, autoAttributes, pos: range } = tree.pop(pos)
  let text = tree.endText()
  const opener = tree.input.slice(tree.input.lastIndexOf('\n', (data.codeStart ?? 0) - 1) + 1, data.codeStart)
  const finalLine = tree.input.slice(tree.input.lastIndexOf('\n', tree.input.length - 2) + 1)
  if (tree.importMode && end - start <= 1 && end >= tree.input.length - 2
    && /^[\r\n]*$/u.test(tree.input.slice(start, end + 1))
    && /(?:>|[-+*]|\d+[.)])\s*$/u.test(opener)
    && /^[ \t>]*\r?\n?$/u.test(finalLine) && /(?:\r?\n){2}$/u.test(text)) {
    text = text.slice(0, text.endsWith('\r\n') ? -2 : -1)
  }
  if (data.format) tree.add({ tag: 'raw_block', format: data.format, text, attributes, autoAttributes, pos: range })
  else tree.add({ tag: 'code_block', lang: data.lang, text, attributes, autoAttributes, pos: range })
})
on('code_language', (tree, start, end) => { tree.top().data.lang = tree.slice(start, end) })
on('thematic_break', (tree, _start, _end, pos) => {
  const node: Node = { tag: 'thematic_break', pos }
  tree.takeBlockAttributes(node)
  tree.add(node)
})

interface DjotOptions { sourcePositions?: boolean }

/** The tree `parse` of djot.js returns, in linear time for headings with the same text. */
export function parseDjot(input: string, options: DjotOptions = {}): Doc {
  return build(input, options, true)
}

/** `parseDjot` for the import: a name every object inherits, as `constructor` or `__proto__`, is a label or key like any other. */
export function readDjot(input: string, options: DjotOptions = {}): Doc {
  try {
    return build(input, options, false)
  } catch (error) {
    if (error instanceof RangeError && error.message.includes('stack')) throw error
    throw new ImportInputError(error instanceof Error ? error.message : String(error), 'djot', 'invalid-input', { cause: error })
  }
}

function build(input: string, options: DjotOptions, inherits: boolean): Doc {
  const tree = new Tree(input, options.sourcePositions === true, inherits)
  const lineEnds = new LineEnds(input)
  let last = 0
  withLineEnds(lineEnds, () => {
    for (const event of parseEvents(lineEnds.read)) {
      const mapped = lineEnds.event(event)
      tree.handle(mapped)
      last = mapped.endpos
    }
  })
  return tree.finish(last)
}
