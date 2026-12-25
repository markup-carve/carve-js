// What an index entry writes beside its text, which each index that shows it repeats.
import { type DirectiveNode, type DocumentNode, type FootnoteNode, type FootnoteRefNode, forEachSlot, type HeadingNode, type ImageNode,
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
import { COPY_SCOPE } from '../snippet-marks.ts'
import { visitTree } from './navigation/common.ts'

type Reference = LinkNode | ImageNode

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length
}

/** C2-N-054, C2-N-055: the link definitions and the notes of one file, then those of the files around it. */
export class FileDefinitions {
  readonly #own = new Map<string, LinkReferenceDefinitionNode>()
  readonly #notes = new Map<string, FootnoteNode>()
  readonly #outer: FileDefinitions | null

  private constructor(file: DocumentNode | IncludeNode, outer: FileDefinitions | null) {
    this.#outer = outer
    for (const node of file.children ?? []) {
      if (node.type === 'link_reference_definition' && !this.#own.has(node.key)) this.#own.set(node.key, node)
      if (node.type === 'footnote' && !this.#notes.has(node.key)) this.#notes.set(node.key, node)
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

  note(key: string): FootnoteNode | undefined {
    return this.#notes.get(key) ?? this.#outer?.note(key)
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
  readonly #shown: Inline[]
  readonly #found = new Map<string, Fallback | undefined>()
  #byText: Map<string, Fallback> | undefined

  /** `shown` is what the entries of the index show. */
  constructor(view: DocumentNode, shown: Inline[]) {
    this.#view = view
    this.#shown = shown
  }

  of(key: string): Fallback | undefined {
    if (this.#found.has(key)) return this.#found.get(key)
    this.#byText ??= fallbacksOf(this.#view, this.#shown)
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

/** The headings and the footnote marks of the body or of one note. */
class Part {
  readonly headings = new Candidates()
  /** The notes that the marks name in their own file. */
  readonly notes: FootnoteNode[] = []
  /** The keys of marks that may resolve in another file: an index entry is copied there, and a snippet copy came from there. */
  readonly copied: string[] = []
}

/** The parts of a view: a note is one of its own. */
class Parts {
  readonly body = new Part()
  readonly #notes = new Map<FootnoteNode, Part>()
  /** The notes that no earlier one of their file replaces (C2-B-085). */
  readonly #first = new Set<FootnoteNode>()
  readonly #files = new Map<Node, FileDefinitions>()
  readonly #top: FileDefinitions
  /** C2-N-092: the includes whose definitions the snippet copies read. */
  readonly #origins = new Set<IncludeNode>()

  constructor(view: DocumentNode, shown: Inline[]) {
    this.#top = FileDefinitions.within(view, null)
    visitTree(view, (node, ancestors) => this.#visit(node, ancestors), true)
    // An entry may come from a snippet definition, whose other marks are written only by its copies.
    visitTree({ type: 'paragraph', children: shown }, (node) => { if (node.type === 'footnote_ref') this.body.copied.push(node.key) }, true)
    // A copy still reads the notes of an include that a transform took out of the view.
    for (const origin of this.#origins) if (!this.#files.has(origin)) this.#visitNotes(origin)
  }

  /** The notes of that file alone: a copy does not read those of an include in it. */
  #visitNotes(origin: IncludeNode): void {
    this.#files.set(origin, FileDefinitions.within(origin, this.#top))
    for (const note of origin.children ?? []) {
      if (note.type === 'footnote') visitTree(note, (node, ancestors) => this.#visit(node, [origin, ...ancestors]), true)
    }
  }

  #visit(node: Node, ancestors: readonly Node[]): void {
    if (node.type === 'include') this.#files.set(node, FileDefinitions.within(node, this.#file(ancestors)))
    else if (node.type === 'footnote') {
      this.#notes.set(node, new Part())
      if (this.#file(ancestors).note(node.key) === node) this.#first.add(node)
    }
    else if (node.type === 'heading') this.#part(ancestors).headings.add(node, !ancestors.some(({ type }) => type === 'block_extension'))
    else if (node.type === 'footnote_ref') this.#mark(node, ancestors)
  }

  #mark(node: FootnoteRefNode, ancestors: readonly Node[]): void {
    if (ancestors.some(({ type }) => type === 'snippet_definition')) return
    const part = this.#part(ancestors)
    const note = this.#file(ancestors).note(node.key)
    if (note !== undefined) part.notes.push(note)
    // C2-N-092: the definition of a snippet copy may be gone from the view.
    const origins = [node, ...ancestors].map((around) => COPY_SCOPE.get(around)).filter((origin) => origin !== undefined)
    if (origins.length > 0 || ancestors.some(({ type }) => type === 'inline_extension')) part.copied.push(node.key)
    for (const origin of origins) if (origin !== null) this.#origins.add(origin)
  }

  #part(ancestors: readonly Node[]): Part {
    const note = ancestors.find((around) => around.type === 'footnote')
    return (note === undefined ? undefined : this.#notes.get(note)) ?? this.body
  }

  #file(ancestors: readonly Node[]): FileDefinitions {
    const include = [...ancestors].reverse().find(({ type }) => type === 'include')
    return (include === undefined ? undefined : this.#files.get(include)) ?? this.#top
  }

  used(): Part[] {
    const byKey = new Map<string, FootnoteNode[]>()
    for (const note of this.#notes.keys()) {
      if (!this.#first.has(note)) continue
      const same = byKey.get(note.key)
      if (same === undefined) byKey.set(note.key, [note])
      else same.push(note)
    }
    // Each key gives its notes once: many files may use the same key.
    const named = ({ notes, copied }: Part): FootnoteNode[] => [...notes, ...copied.flatMap((key) => {
      const same = byKey.get(key) ?? []
      byKey.delete(key)
      return same
    })]
    const used = new Set(named(this.body))
    for (const note of used) for (const next of named(this.#notes.get(note) ?? new Part())) used.add(next)
    return [...used].flatMap((note) => this.#notes.get(note) ?? [])
  }
}

function fallbacksOf(view: DocumentNode, shown: Inline[]): Map<string, Fallback> {
  const parts = new Parts(view, shown)
  parts.body.headings.addNotes(parts.used().map(({ headings }) => headings))
  return parts.body.headings.fallbacks()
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
    if (node.type === 'footnote_ref') return this.#definitions.note(node.key) === undefined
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
