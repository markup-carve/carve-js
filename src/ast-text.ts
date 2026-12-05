// The plain text of inline nodes (C2-H-143): what a heading id, a task label, a caption label
// and the text of a cross-reference are made of. A node gives the literal text it carries or nothing.
import {
  type Block, type ExtensionDeclaration, forEachSlot, type Inline, isInlineParent, type Node, type NodeHandlers,
  type NodeOfType, SOURCE_ORDER,
  type RubyNode, type SmartPunctuationNode,
} from './ast.ts'
import { SMART_GLYPHS, SMART_KIND_NAMES } from './inline-tables.ts'

const NO_BREAK_SPACE = ' '

function rubyText(node: RubyNode): string {
  let out = ''
  for (const pair of node.pairs) out += `${plainText(pair.base)}(${plainText(pair.annotation)})`
  return out
}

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
  ruby: rubyText,
  // An index entry is no part of the text it stands in.
  inline_extension: (node) => (isIndexEntry(node) ? '' : plainText(node.children)),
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

/** The text of one node: its own, or nothing, or else that of its inline children. */
function textOf(node: Inline): string {
  const own = ownText(node)
  if (own !== undefined) return own
  return isInlineParent(node) && !SILENT.includes(node.type) ? plainText(node.children) : ''
}

/**
 * C2-B-208: the plain text of the label of a caption. It is that of a heading, except that a
 * symbol gives the text the caption writes for it (C2-H-101): its entry in `symbols`, or its source.
 */
export function captionLabelText(nodes: readonly Inline[], symbols: Readonly<Record<string, string>>): string {
  let out = ''
  for (const node of nodes) {
    if (node.type === 'symbol') {
      out += symbolText(node.name, symbols)
      continue
    }
    const own = ownText(node)
    if (own !== undefined) out += own
    else if (isInlineParent(node) && !SILENT.includes(node.type)) out += captionLabelText(node.children, symbols)
  }
  return out
}

function symbolText(name: string, symbols: Readonly<Record<string, string>>): string {
  return Object.hasOwn(symbols, name) ? symbols[name]! : `:${name}:`
}

export function plainText(nodes: readonly Inline[]): string {
  let out = ''
  for (const node of nodes) out += textOf(node)
  return out
}

/** Plain text that keeps the source spelling of smart punctuation, including nested inline nodes. */
export function sourcePlainText(nodes: readonly Inline[]): string {
  let out = ''
  for (const node of nodes) {
    if (node.type === 'smart_punctuation') out += node.source
    else if (node.type === 'ruby') {
      for (const pair of node.pairs) out += `${sourcePlainText(pair.base)}(${sourcePlainText(pair.annotation)})`
    } else if (node.type === 'inline_extension') {
      if (!isIndexEntry(node)) out += sourcePlainText(node.children)
    } else if (isInlineParent(node) && !SILENT.includes(node.type)) out += sourcePlainText(node.children)
    else out += ownText(node) ?? ''
  }
  return out
}

/**
 * The plain text a render writes as generated text (cross-reference text, task names, index back-link names): the
 * source of smart punctuation while smart typography is off, as 0.1 wrote it. Ids and keys keep `plainText`.
 */
export function writtenText(nodes: readonly Inline[]): string {
  return textSmart ? plainText(nodes) : sourcePlainText(nodes)
}

/** The plain text of the blocks of an item, for the label of its task box: the text of its leaves, joined by spaces. */
export function blockText(nodes: readonly Block[]): string {
  const parts: string[] = []
  for (const node of nodes) {
    if (node.type === 'paragraph' || node.type === 'heading') parts.push(writtenText(node.children))
  }
  return parts.join(' ')
}

/** C2-H-174: after direct text, read inline text in other descendant blocks in document order. */
export function taskText(nodes: readonly Block[], declarations: readonly ExtensionDeclaration[] = []): string {
  const direct = blockText(nodes)
  if (direct.trim() !== '') return direct
  const parts: string[] = []
  function visitSlots(node: Node): void {
    forEachSlot(node, (slot, step) => {
      if (step === 'title') {
        if ('title' in node && node.title !== undefined) {
          const text = writtenText(node.title).trim()
          if (text !== '') parts.push(text)
        }
      } else for (const child of slot) visit(child)
    }, SOURCE_ORDER, declarations)
  }
  function visit(node: Node): void {
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'line' || node.type === 'cell_paragraph' ||
      node.type === 'definition_term' || node.type === 'leaf_extension') {
      const text = writtenText(node.children).trim()
      if (text !== '') parts.push(text)
    }
    visitSlots(node)
  }
  for (const node of nodes) {
    if (node.type === 'paragraph' || node.type === 'heading') visitSlots(node)
    else visit(node)
  }
  return parts.join(' ')
}
