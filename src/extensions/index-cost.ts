// What an index entry writes beside its text, which each index that shows it repeats.
import { type DirectiveNode, type DocumentNode, type FootnoteRefNode, forEachSlot, type HeadingNode, type ImageNode,
  type IncludeNode, type Inline, type LinkNode, type LinkReferenceDefinitionNode, type Node, type XrefNode } from '../ast.ts'
import { plainText } from '../ast-text.ts'
import { isAuthoredAttributeOmitted } from '../carrier-names.ts'
import { attributeBlockText, escapeAttribute, escapeText, isAuthoredAttributeValueFiltered,
  isUrlAllowed } from '../html-attributes.ts'
import { mergedLang } from '../html-inline.ts'
import { admitsType } from '../profile.ts'
import { type RenderOutput } from '../render-output.ts'
import { PROFILES } from '../render-tables.ts'
import { headingId, headingTextKey } from '../resolve-targets.ts'
import { referenceHeadingKey } from '../resolve.ts'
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

/** The heading a reference falls back to, not certain where the final render decides which heading wins or whether one does. */
interface Fallback { url: string, certain: boolean }

/** C2-I-084: the destinations of the references that only a heading resolves. A heading belongs to every file. */
export class HeadingDestinations {
  readonly #view: DocumentNode
  readonly #found = new Map<string, Fallback | undefined>()
  #byText: Map<string, Fallback> | undefined

  constructor(view: DocumentNode) {
    this.#view = view
  }

  of(key: string): Fallback | undefined {
    if (this.#found.has(key)) return this.#found.get(key)
    this.#byText ??= fallbacksOf(this.#view)
    const fallback = this.#byText.size === 0 ? undefined : this.#byText.get(referenceHeadingKey(key))
    this.#found.set(key, fallback)
    return fallback
  }
}

/** The headings that a text may resolve to: the first certain one of the walk ends the choice. */
class Candidates {
  readonly #byText = new Map<string, { id: string, bytes: number, open: boolean, certain: boolean }>()

  /** `certain` is false for a heading in an extension, which is written from a renderer or a fallback, or in a note. */
  add(heading: HeadingNode, certain: boolean): void {
    const id = headingId(heading)
    const text = id === undefined ? '' : headingTextKey(heading)
    if (id === undefined || text === '') return
    const known = this.#byText.get(text)
    if (known?.open === false) return
    const bytes = utf8Length(escapeAttribute(id))
    const longest = known === undefined || bytes > known.bytes ? { id, bytes } : known
    this.#byText.set(text, { id: longest.id, bytes: longest.bytes, open: !certain, certain: certain && known === undefined })
  }

  fallbacks(): Map<string, Fallback> {
    return new Map([...this.#byText].map(([text, { id, certain }]) => [text, { url: `#${id}`, certain }]))
  }

  /** Adds what the notes hold: any of them may come first, but a note keeps the order of its own headings. */
  addNotes(notes: Iterable<Candidates>): void {
    const open = (text: string): boolean => this.#byText.get(text)?.open !== false
    const added = [...notes].flatMap((note) => [...note.#byText]).filter(([text]) => open(text))
    for (const [text, { id, bytes }] of added) {
      const known = this.#byText.get(text)
      if (known === undefined || bytes > known.bytes) this.#byText.set(text, { id, bytes, open: true, certain: false })
    }
  }
}

function fallbacksOf(view: DocumentNode): Map<string, Fallback> {
  const body = new Candidates()
  const notes = new Map<Node, Candidates>()
  const byKey = new Map<string, Candidates[]>()
  const marks = new Map<string | null, string[]>()
  visitTree(view, (node, ancestors) => {
    if (node.type === 'footnote') {
      const own = new Candidates()
      notes.set(node, own)
      append(byKey, node.key, own)
    }
    if (node.type !== 'heading' && node.type !== 'footnote_ref') return
    const note = ancestors.find((around) => around.type === 'footnote')
    if (node.type === 'heading') {
      const list = note === undefined ? body : notes.get(note)
      list?.add(node, !ancestors.some(({ type }) => type === 'block_extension'))
    } else if (!ancestors.some(({ type }) => type === 'snippet_definition')) append(marks, note?.key ?? null, node.key)
  }, true)
  const used = new Set(marks.get(null))
  for (const key of used) for (const mark of marks.get(key) ?? []) used.add(mark)
  body.addNotes([...used].flatMap((key) => byKey.get(key) ?? []))
  return body.fallbacks()
}

function append<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key)
  if (list === undefined) lists.set(key, [value])
  else list.push(value)
}

/** What a link, an image or a cross-reference resolves to in the file of the index. */
interface Target {
  url: string | undefined
  tooltip: string | undefined
  definition: LinkReferenceDefinitionNode | undefined
  /** False where the render may also leave the reference unresolved: the costlier form counts. */
  certain?: boolean
}

/** The cost of entries in the indexes of one file under one render. */
export class IndexCost {
  readonly #definitions: FileDefinitions
  readonly #headings: HeadingDestinations
  readonly #output: RenderOutput
  readonly #writesRaw: boolean

  constructor(definitions: FileDefinitions, headings: HeadingDestinations, output: RenderOutput) {
    this.#definitions = definitions
    this.#headings = headings
    this.#output = output
    const rule = PROFILES.get(output.profile)
    this.#writesRaw = rule === undefined || admitsType(rule, 'raw_inline', false)
  }

  of(display: readonly Inline[]): number {
    let bytes = 0
    const pending: { node: Node, inLink: boolean }[] = display.map((node) => ({ node, inLink: false }))
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { node, inLink } = next
      const target = this.#target(node)
      const anchor = node.type !== 'image' && target?.url !== undefined && target.certain !== false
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
    // C2-H-083, C2-I-081, C2-I-083: a heading comes last, and never for a shortcut reference or an image.
    const heading = node.type === 'link' && node.refForm !== 'shortcut' ? this.#headings.of(node.key) : undefined
    return { url: heading?.url, tooltip: undefined, definition: undefined, certain: heading?.certain ?? true }
  }

  /** The bytes of what a node writes that gives no plain text. */
  #silent(node: Node): number {
    if (node.type === 'raw_inline') {
      // C2-H-165: a profile without raw content writes the content of every format as text.
      if (!this.#writesRaw) return utf8Length(escapeText(node.value))
      if (node.format !== 'html') return 0
      return utf8Length(this.#output.rawHtml ? node.value : escapeText(node.value))
    }
    if (node.type === 'inline_footnote') return utf8Length(escapeText(plainText(node.children)))
    if (node.type !== 'symbol') return 0
    const { symbols } = this.#output
    return utf8Length((Object.hasOwn(symbols, node.name) ? symbols[node.name] : undefined) ?? node.name)
  }

  #written(node: Node, target: Target | undefined): number {
    if (this.#isUnresolved(node, target)) return literalBytes(node)
    const bytes = this.#element(node, target)
    return target?.certain === false && isReference(node) ? Math.max(bytes, literalBytes(node)) : bytes
  }

  #element(node: Node, target: Target | undefined): number {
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
