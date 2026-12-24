// What an index entry writes beside its text, which each index that shows it repeats.
import { type DirectiveNode, type DocumentNode, type FootnoteRefNode, forEachSlot, type ImageNode, type IncludeNode,
  type Inline, type LinkNode, type LinkReferenceDefinitionNode, type Node, type XrefNode } from '../ast.ts'
import { plainText } from '../ast-text.ts'
import { isAuthoredAttributeOmitted } from '../carrier-names.ts'
import { attributeBlockText, escapeAttribute, escapeCarrierText, escapeText, isAuthoredAttributeValueFiltered,
  isUrlAllowed } from '../html-attributes.ts'
import { mergedLang } from '../html-inline.ts'
import { type RenderOutput } from '../render-output.ts'
import { visitTree } from './navigation/common.ts'

type Reference = LinkNode | ImageNode

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length
}

/** C2-N-054, C2-N-055: the link definitions and the notes of one file, then those of the files around it. */
export class FileDefinitions {
  readonly #own = new Map<string, LinkReferenceDefinitionNode>()
  readonly #notes = new Set<string>()
  readonly #outer: FileDefinitions | null

  private constructor(file: DocumentNode | IncludeNode, outer: FileDefinitions | null) {
    this.#outer = outer
    for (const node of file.children ?? []) {
      if (node.type === 'link_reference_definition' && !this.#own.has(node.key)) this.#own.set(node.key, node)
      if (node.type === 'footnote') this.#notes.add(node.key)
    }
  }

  /** The definitions of `file`: `outer` itself where the file has none, so that an entry is measured once for both. */
  static within(file: DocumentNode | IncludeNode, outer: FileDefinitions | null): FileDefinitions {
    const definitions = new FileDefinitions(file, outer)
    return outer !== null && definitions.#own.size + definitions.#notes.size === 0 ? outer : definitions
  }

  of(key: string): LinkReferenceDefinitionNode | undefined {
    return this.#own.get(key) ?? this.#outer?.of(key)
  }

  hasNote(key: string): boolean {
    return this.#notes.has(key) || this.#outer?.hasNote(key) === true
  }
}

/**
 * The definitions of the file each `::: index` directive stands in, which the references of its entries resolve against.
 * `included` is false when the view holds no include, which saves the walk.
 */
export function indexDefinitions(view: DocumentNode, included: boolean): (directive: DirectiveNode) => FileDefinitions {
  const top = FileDefinitions.within(view, null)
  if (!included) return () => top
  const files = new Map<Node, FileDefinitions>()
  const found = new Map<DirectiveNode, FileDefinitions>()
  visitTree(view, (node, ancestors) => {
    if (node.type !== 'include' && (node.type !== 'directive' || node.kind !== 'index')) return
    const include = [...ancestors].reverse().find(({ type }) => type === 'include')
    const around = include === undefined ? top : files.get(include) ?? top
    if (node.type === 'directive') found.set(node, around)
    else files.set(node, FileDefinitions.within(node, around))
  }, false)
  return (directive) => found.get(directive) ?? top
}

/** What a link, an image or a cross-reference resolves to in the file of the index. */
interface Target { url: string | undefined, tooltip: string | undefined, definition: LinkReferenceDefinitionNode | undefined }

/** The cost of entries in the indexes of one file under one render. */
export class IndexCost {
  readonly #definitions: FileDefinitions
  readonly #output: RenderOutput

  constructor(definitions: FileDefinitions, output: RenderOutput) {
    this.#definitions = definitions
    this.#output = output
  }

  of(display: readonly Inline[]): number {
    let bytes = 0
    const pending: { node: Node, inLink: boolean }[] = display.map((node) => ({ node, inLink: false }))
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { node, inLink } = next
      const target = this.#target(node)
      const anchor = node.type !== 'image' && target?.url !== undefined
      // C2-H-081: a link inside link text writes no element. An unresolved reference is written there too.
      if (!anchor || !inLink) bytes += this.#written(node, target) + this.#silent(node)
      // A note stands outside the link that its mark is in.
      const below = node.type !== 'inline_footnote' && (inLink || (node.type === 'link' && anchor))
      forEachSlot(node, (children) => { for (const child of children) pending.push({ node: child, inLink: below }) })
    }
    return bytes
  }

  #target(node: Node): Target | undefined {
    if (node.type === 'autolink' || node.type === 'xref') return { url: node.href, tooltip: undefined, definition: undefined }
    if (node.type !== 'link' && node.type !== 'image') return undefined
    const url = node.type === 'link' ? node.href : node.src
    if (node.key === undefined) return { url, tooltip: node.tooltip, definition: undefined }
    const definition = this.#definitions.of(node.key)
    if (definition !== undefined) return { url: definition.href, tooltip: definition.tooltip, definition }
    // Without a definition only a heading resolves it (C2-H-083), and a heading belongs to every file.
    return { url: url?.startsWith('#') === true ? url : undefined, tooltip: undefined, definition: undefined }
  }

  /** The bytes of what a node writes that gives no plain text. */
  #silent(node: Node): number {
    if (node.type === 'raw_inline') {
      if (node.format !== 'html') return 0
      if (this.#output.rawHtml) return utf8Length(node.value)
      return utf8Length(this.#output.roundtrip ? escapeCarrierText(node.value) : escapeText(node.value))
    }
    if (node.type === 'inline_footnote') return utf8Length(escapeText(plainText(node.children)))
    if (node.type !== 'symbol') return 0
    const { symbols } = this.#output
    return utf8Length((Object.hasOwn(symbols, node.name) ? symbols[node.name] : undefined) ?? node.name)
  }

  #written(node: Node, target: Target | undefined): number {
    if (this.#isUnresolved(node, target)) return literalBytes(node)
    const definition = target?.definition
    const attrs = [node.attrs, definition?.attrs].filter((own) => own !== undefined)
    let bytes = this.#carriers(node, definition)
    const add = (name: string, value: string): void => { bytes += pairBytes(name, value) }
    for (const name of new Set(attrs.flatMap(({ classes = [] }) => classes))) bytes += utf8Length(escapeAttribute(name)) + 1
    const written = this.#structural(node, target)
    for (const [name, value] of written) add(name, value)
    // A copy of the term drops its own id, never that of the definition.
    if (definition?.attrs?.id !== undefined) add('id', definition.attrs.id)
    for (const [key, value] of attrs.flatMap(({ keyValues = [] }) => keyValues)) {
      const name = key.toLowerCase()
      if (isAuthoredAttributeOmitted(key) || written.has(name) || countedElsewhere(node, name)) continue
      written.set(name, value)
      add(key, isAuthoredAttributeValueFiltered(name, value, this.#output.urlPolicy) ? '' : value)
    }
    return bytes
  }

  #isUnresolved(node: Node, target: Target | undefined): node is Reference | XrefNode | FootnoteRefNode {
    if (node.type === 'footnote_ref') return !this.#definitions.hasNote(node.key)
    return target !== undefined && target.url === undefined
  }

  /** The attributes an element writes from the fields of its node, which replace an authored pair (C2-H-010). */
  #structural(node: Node, target: Target | undefined): Map<string, string> {
    const pairs = new Map<string, string>()
    const add = (name: string, value: string | undefined): void => { if (value !== undefined) pairs.set(name, value) }
    // C2-I-029: the shorthand `{:xx}` is a field of the node and is written as `lang`.
    add('lang', mergedLang(node, target?.definition))
    add('dir', node.dir)
    if (target?.url === undefined) return pairs
    // C2-H-082: a denied destination is written empty.
    add(node.type === 'image' ? 'src' : 'href', isUrlAllowed(target.url, this.#output.urlPolicy) ? target.url : '')
    add('title', target.tooltip)
    return pairs
  }

  /** What `roundtrip` adds to a reference (C2-H-139, C2-H-224). */
  #carriers(node: Node, definition: LinkReferenceDefinitionNode | undefined): number {
    if (!this.#output.roundtrip) return 0
    if (node.type === 'footnote_ref') return pairBytes('data-carve-footnote-label', node.key)
    if (!isReference(node) || node.key === undefined) return 0
    const merged = definition === undefined ? '' : attributeBlockText(definition)
    const form = node.refForm === 'collapsed' || node.refForm === 'shortcut' ? ` data-carve-ref-${node.refForm}`.length : 0
    return pairBytes('data-carve-ref', node.key) + form + (merged === '' ? 0 : pairBytes('data-carve-ref-attrs', merged))
  }
}

function pairBytes(name: string, value: string): number {
  return utf8Length(name) + utf8Length(escapeAttribute(value)) + 4
}

function isReference(node: Node): node is Reference {
  return node.type === 'link' || node.type === 'image'
}

/** The names of `node` that an authored pair does not write, and whose bytes are counted elsewhere: as text or as derived text. */
function countedElsewhere(node: Node, name: string): boolean {
  return (node.type === 'image' && name === 'alt' && node.alt !== undefined) || (node.type === 'abbreviation' && name === 'title')
}

/** C2-H-085, C2-H-086: an unresolved reference writes its attribute block as text, and its key unless it is collapsed. */
function literalBytes(node: Reference | XrefNode | FootnoteRefNode): number {
  const bytes = utf8Length(escapeText(attributeBlockText(node))) + 4
  return !isReference(node) || node.refForm === 'full' ? bytes + utf8Length(escapeText(node.key ?? '')) : bytes
}
