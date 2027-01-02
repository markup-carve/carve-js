// The plain text of inline nodes (C2-H-143): what a heading id, a task label, a caption label
// and the text of a cross-reference are made of. A node gives the literal text it carries or nothing.
import { pushReversed } from './arrays.ts'
import {
  type Block, expandedBlocks, type ExtensionDeclaration, forEachSlot, type Inline, isInlineParent, type Node, type NodeHandlers,
  type NodeOfType, SOURCE_ORDER,
  type RubyNode, type SmartPunctuationNode,
} from './ast.ts'
import { SMART_GLYPHS, SMART_KIND_NAMES } from './inline-tables.ts'
import { trimWhiteSpace } from './unicode.ts'

const NO_BREAK_SPACE = ' '

const GLYPH_OF_KIND: ReadonlyMap<string, string> = new Map(SMART_KIND_NAMES.map((kind, at) => [kind, SMART_GLYPHS[at] ?? '']))

/** C2-H-078: the one glyph of a kind (data/smart-punctuation.json). */
export function kindGlyph(kind: string): string | undefined {
  return GLYPH_OF_KIND.get(kind)
}

/** C2-H-078, C2-A-098: the glyph a node carries, or else the one glyph of its kind (data/smart-punctuation.json). */
export function smartGlyph(node: SmartPunctuationNode): string {
  return node.glyph ?? GLYPH_OF_KIND.get(node.kind) ?? node.source
}

/** The opening and closing double quote, the opening and closing single quote, and the apostrophe. */
export type QuoteGlyphs = readonly [string, string, string, string, string]

const QUOTE_KINDS = ['left_double_quote', 'right_double_quote', 'left_single_quote', 'right_single_quote', 'apostrophe']

/**
 * C2-X-075, C2-I-105: the glyph a node is written as. A quote or the apostrophe that carries the glyph of its kind
 * takes that of `quotes`; an authored glyph stays.
 */
export function quotedGlyph(node: SmartPunctuationNode, quotes: QuoteGlyphs | null): string {
  const glyph = smartGlyph(node)
  if (quotes === null) return glyph
  const at = QUOTE_KINDS.indexOf(node.kind)
  return at < 0 || glyph !== kindGlyph(node.kind) ? glyph : quotes[at]!
}

// How plain text writes smart punctuation; a render or an export sets it from its smartTypography and quote glyphs.
let textQuotes: QuoteGlyphs | null = null
let textSmart = true

/**
 * Runs `run` with plain text writing smart punctuation as a render with `smart` and `quotes` writes it
 * (C2-H-143: the glyph a node is written as; C2-H-078: its source while smart typography is off).
 */
export function withTextTypography<T>(smart: boolean, quotes: QuoteGlyphs | null, run: () => T): T {
  const outerQuotes = textQuotes
  const outerSmart = textSmart
  textQuotes = smart ? quotes : null
  textSmart = smart
  try {
    return run()
  } finally {
    textQuotes = outerQuotes
    textSmart = outerSmart
  }
}

function valueText(node: { value: string }): string {
  return node.value
}

// C2-H-143: the node types that give text of their own.
const TEXT_OF: NodeHandlers<string> = {
  text: valueText, code: valueText, math: valueText, literal_inline: valueText,
  non_breaking_space: () => NO_BREAK_SPACE,
  soft_break: () => ' ', hard_break: () => ' ',
  smart_punctuation: (node) => quotedGlyph(node, textQuotes),
  abbreviation: (node) => node.key,
  mention: (node) => `@${node.target}`,
  tag: (node) => `#${node.name}`,
  autolink: (node) => node.text ?? node.href,
  image: (node) => node.alt ?? '',
  caption_number: (node) => (node.n === undefined ? '' : String(node.n)),
}

/** C2-H-143: an inline extension named `index` gives no text. */
export function isIndexEntry(node: Inline): boolean {
  return node.type === 'inline_extension' && node.name === 'index'
}

/** C2-H-143: the text of a node type that gives text of its own, or undefined for one that does not. */
function ownText(node: Inline): string | undefined {
  return textOfType(node.type, node)
}

function textOfType<T extends keyof NodeOfType>(type: T, node: NodeOfType[T]): string | undefined {
  return TEXT_OF[type]?.(node, undefined)
}

// C2-H-143: the node types that give nothing, so a comment or a note never moves an id.
const SILENT = ['footnote_ref', 'inline_footnote', 'xref', 'symbol', 'raw_inline', 'critic_comment', 'comment', 'citation_group']

/** C2-H-143: whether a node gives no text, whatever it holds. */
export function isSilent(node: Inline): boolean {
  return isIndexEntry(node) || SILENT.includes(node.type)
}

type Symbols = Readonly<Record<string, string>>

/** C2-H-143: plain text, including ruby punctuation, without recursing through expanded snippet copies. */
class InlineText {
  private readonly pending: (Inline | string)[] = []

  private push(nodes: readonly Inline[]): void {
    pushReversed(this.pending, nodes)
  }

  private ruby(node: RubyNode): void {
    for (const pair of [...node.pairs].reverse()) {
      this.pending.push(')')
      this.push(pair.annotation)
      this.pending.push('(')
      this.push(pair.base)
    }
  }

  read(nodes: readonly Inline[], source: boolean, symbols?: Symbols): string {
    let out = ''
    this.push(nodes)
    for (let node = this.pending.pop(); node !== undefined; node = this.pending.pop()) {
      if (typeof node === 'string') out += node
      else if (symbols !== undefined && (node.type === 'ruby' || node.type === 'inline_extension')) out += plainText([node])
      else if (node.type === 'ruby') this.ruby(node)
      else if (source && node.type === 'smart_punctuation') out += node.source
      else if (node.type === 'symbol' && symbols !== undefined) out += symbolText(node.name, symbols)
      else if (isInlineParent(node) && !isSilent(node)) this.push(node.children)
      else out += ownText(node) ?? ''
    }
    return out
  }
}

function readText(nodes: readonly Inline[], source: boolean, symbols?: Symbols): string {
  // Most headings, terms and labels hold one text.
  const only = nodes.length === 1 ? nodes[0] : undefined
  return only?.type === 'text' ? only.value : new InlineText().read(nodes, source, symbols)
}

/** C2-B-208: the label of a caption reads each symbol as its entry or its source. */
export function captionLabelText(nodes: readonly Inline[], symbols: Symbols): string {
  return readText(nodes, false, symbols)
}

function symbolText(name: string, symbols: Symbols): string {
  return Object.hasOwn(symbols, name) ? symbols[name]! : `:${name}:`
}

export function plainText(nodes: readonly Inline[]): string {
  return readText(nodes, false)
}

/** Plain text that keeps the source spelling of smart punctuation, including nested inline nodes. */
export function sourcePlainText(nodes: readonly Inline[]): string {
  return readText(nodes, true)
}

/**
 * The plain text a render writes as generated text (cross-reference text, task names, index back-link names): the
 * source of smart punctuation while smart typography is off, as 0.1 wrote it. Ids and keys keep `plainText`.
 */
export function writtenText(nodes: readonly Inline[]): string {
  return textSmart ? plainText(nodes) : sourcePlainText(nodes)
}

/** The plain text of the blocks of an item, for the label of its task box: the text of its leaves, joined by spaces. */
export function blockText(nodes: readonly Node[]): string {
  const parts: string[] = []
  for (const node of nodes) {
    if (node.type === 'paragraph' || node.type === 'heading') parts.push(writtenText(node.children))
  }
  return parts.join(' ')
}

/** A definition that an include brought into an item is no block of it. */
const NO_BLOCKS: ReadonlySet<string> = new Set(['footnote', 'citation_definition', 'snippet_definition'])

/** C2-H-174: after direct text, read inline text in other descendant blocks in document order. */
export function taskText(nodes: readonly Block[], declarations: readonly ExtensionDeclaration[] = []): string {
  const direct = blockText(expandedBlocks(nodes))
  if (trimWhiteSpace(direct) !== '') return direct
  const parts: string[] = []
  const pending: (Node | string)[] = []
  pushReversed(pending, nodes)
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node === 'string') {
      if (node !== '') parts.push(node)
      continue
    }
    if (NO_BLOCKS.has(node.type)) continue
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'line' || node.type === 'cell_paragraph' ||
      node.type === 'definition_term' || node.type === 'leaf_extension') {
      const text = trimWhiteSpace(writtenText(node.children))
      if (text !== '') parts.push(text)
    }
    const parent = node
    const children: (Node | string)[] = []
    forEachSlot(parent, (slot, step) => {
      if (step === 'title') {
        if ('title' in parent && parent.title !== undefined) children.push(trimWhiteSpace(writtenText(parent.title)))
      } else for (const child of slot) children.push(child)
    }, SOURCE_ORDER, declarations)
    pushReversed(pending, children)
  }
  return parts.join(' ')
}
