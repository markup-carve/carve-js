// C2-X-023, C2-X-049, C2-W-006: an inline source form that does not read back at its place gives way to the fallback. The
// fallback is put into the list of its parent before the write, so it is escaped as any other content there.
import { spliceAll } from './arrays.ts'
import {
  type BlockExtensionNode, childNodes, type DocumentNode, forEachSlot,
  type InlineExtensionNode, isQualifiedExtension, type Node, type RubyNode,
} from './ast.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { codePointBefore, isWordCharacter } from './unicode.ts'
import { braceBlock } from './write-attributes.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { fallbackLoss, holdsFallback } from './write-state.ts'
import type { WriteOptions } from './write.ts'

export function hasInlineSource(node: Node): node is InlineExtensionNode {
  return node.type === 'inline_extension' && isQualifiedExtension(node) && node.source?.form === 'inline'
}

function endsInWord(text: string, before: boolean): boolean {
  return text === '' ? before : isWordCharacter(codePointBefore(text, text.length))
}

/** C2-I-090, C2-I-129: whether no source form starts behind `node`. `before` is the answer in front of it. */
function closesPlace(node: Node, before: boolean): boolean {
  if (node.type === 'text') return endsInWord(node.value, before)
  if (node.type === 'mention') return endsInWord(node.target, before)
  if (node.type === 'tag') return endsInWord(node.name, before)
  // C2-I-026: a braced comment counts as nothing.
  if (node.type === 'comment') return node.form === 'braced' && before
  // An attribute block behind any other node ends with a brace.
  if (braceBlock(node) !== '') return false
  if (node.type === 'citation_group') return endsInWord(node.raw, before)
  if (node.type === 'abbreviation') return endsInWord(node.key, before)
  // The colon of a text can take a backslash, the one of a symbol cannot.
  return node.type === 'symbol'
}

/** Slots that Carve source has no place for, so what they hold is lost with them. */
const UNWRITTEN_SLOTS = new Set(['longDescription', 'short'])

function isWrittenSlot(node: Node, step: string): boolean {
  // The title of a code block is written as text.
  if (node.type === 'code_block' && step === 'title') return false
  return !step.startsWith('metadata/') && !UNWRITTEN_SLOTS.has(step) && (node.type !== 'include' || step === 'caption')
}

/** A walk over what the writer writes of a tree, in which `refused` holds the paths of the extensions that give their fallback. */
class SourcePlaces {
  private readonly document: DocumentNode
  private readonly refused: Set<string>

  constructor(document: DocumentNode, refused: Set<string>) {
    this.document = document
    this.refused = refused
  }

  /** Refuses each inline source that starts nothing where it stands. */
  refuseClosed(): void {
    this.slots(this.document, '')
  }

  private slots(node: Node, path: string): void {
    if (node.type === 'citation_group') return
    forEachSlot(node, (children, step) => {
      if (isWrittenSlot(node, step)) this.list(children, `${path}/${step}`, false)
    }, undefined, this.document.extensions)
  }

  /** Whether no source form starts behind the last of `nodes`. A single slot holds a caption, whose path has no index. */
  private list(nodes: readonly Node[], path: string, before: boolean): boolean {
    let closed = before
    nodes.forEach((node, at) => {
      closed = this.sibling(node, node.type === 'caption' ? path : `${path}/${at}`, closed)
    })
    return closed
  }

  private sibling(node: Node, path: string, before: boolean): boolean {
    if (node.type === 'small_caps') return this.list(childNodes(node), `${path}/children`, before)
    if (node.type === 'ruby') return this.ruby(node, path, before)
    if (isQualifiedExtension(node)) return this.extension(node, path, before)
    this.slots(node, path)
    return closesPlace(node, before)
  }

  /** A ruby is written as each base with its annotation in parentheses. */
  private ruby(node: RubyNode, path: string, before: boolean): boolean {
    node.pairs.forEach(({ base, annotation }, at) => {
      this.list(base, `${path}/pairs/${at}/base`, at === 0 && before)
      this.list(annotation, `${path}/pairs/${at}/annotation`, false)
    })
    return false
  }

  private extension(node: BlockExtensionNode | InlineExtensionNode, path: string, before: boolean): boolean {
    if (before && hasInlineSource(node)) this.refused.add(path)
    // A source that is written holds the slots, so they are not written themselves.
    if (node.source !== undefined && !this.refused.has(path)) return false
    return node.fallback === undefined ? this.list(node.children, `${path}/children`, before)
      : this.list(node.fallback, `${path}/fallback`, before)
  }
}

/** Adds to `refused` the paths of the inline sources of `document` that start nothing where they stand. */
export function refuseClosedPlaces(document: DocumentNode, refused: Set<string>): void {
  new SourcePlaces(document, refused).refuseClosed()
}

/** A copy of a tree in which each refused inline extension is replaced by its fallback. */
export class PlacedFallbacks {
  readonly document: DocumentNode
  private readonly source: DocumentNode
  private readonly refused: ReadonlySet<string>
  /** For each list that holds a fallback, the steps that led to its nodes. */
  private readonly steps = new Map<readonly Node[], string[]>()
  /** The paths of those lists in `source`. */
  private readonly slots = new Set<string>()

  constructor(source: DocumentNode, refused: ReadonlySet<string>, copied: DocumentNode | null) {
    this.source = source
    this.refused = refused
    this.document = copied ?? copySlotTree(source)
    this.place(this.document, '')
  }

  private place(node: Node, path: string): void {
    forEachSlot(node, (children, step, single) => {
      const slot = `${path}/${step}`
      children.forEach((child, at) => { this.place(child, single ? slot : `${slot}/${at}`) })
      if (!single && children.some((child, at) => this.isRefused(child, `${slot}/${at}`))) this.fill(children, slot)
    }, undefined, this.document.extensions)
  }

  private isRefused(node: Node, path: string): node is InlineExtensionNode {
    return hasInlineSource(node) && this.refused.has(path)
  }

  private fill(nodes: readonly Node[], slot: string): void {
    const steps: string[] = []
    // The copy owns its lists.
    const list = nodes as Node[]
    const filled = list.flatMap((node, at): Node[] => {
      if (!this.isRefused(node, `${slot}/${at}`)) {
        steps.push(`${at}`)
        return [node]
      }
      const field = node.fallback === undefined ? 'children' : 'fallback'
      const content = node.fallback ?? node.children
      content.forEach((_, index) => { steps.push(`${at}/${field}/${index}`) })
      return content
    })
    // A list without content is a loss of its host, so an extension that gives nothing stays as its own loss.
    const [first] = list
    if (filled.length === 0 && first !== undefined && isQualifiedExtension(first)) {
      const { source: _source, attrs: _attrs, lang: _lang, dir: _dir, ...rest } = first
      filled.push(rest)
      steps.push('0')
    }
    spliceAll(list, 0, list.length, filled)
    this.steps.set(list, steps)
    this.slots.add(slot)
  }

  /** The path in the source tree of `path` in the written one. */
  private sourcePath(path: string): string {
    let at: unknown = this.document
    let mapped = ''
    for (const token of path.split('/').slice(1)) {
      const steps = Array.isArray(at) ? this.steps.get(at) : undefined
      mapped += `/${steps?.[Number(token)] ?? token}`
      at = typeof at === 'object' && at !== null ? Reflect.get(at, token) : undefined
    }
    return mapped
  }

  /** `diagnostics` of the written tree, with the loss of each refused extension, at the paths of the source tree. */
  losses(diagnostics: readonly Diagnostic[]): Diagnostic[] {
    const reported = new Set<string>()
    for (const entry of diagnostics) {
      if (entry.path === undefined) continue
      entry.path = this.sourcePath(entry.path)
      if (holdsFallback(entry)) reported.add(entry.path)
    }
    const lost: Diagnostic[] = []
    walkPlaces(this.source, (frame, ordinal) => {
      if (!hasInlineSource(frame.node)) return
      const place = placeOf(frame, ordinal)
      if (!this.refused.has(place.pointer) || reported.has(place.pointer)) return
      const entry = fallbackLoss(frame.node)
      placeAt(entry, frame.node, place, '')
      lost.push(entry)
    })
    return inDocumentOrder(this.source, [...lost, ...diagnostics])
  }

  /** `options` without the layout facts of the content around a fallback, whose places they no longer name. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    const layout = options?.layout
    if (layout === undefined) return options
    const above = new Set<string>()
    for (const slot of this.slots) for (const path of pathsAbove(slot)) above.add(path)
    const nodes = layout.nodes.filter(({ path, wraps }) => (wraps === undefined || !above.has(path)) &&
      !pathsAbove(path).some((parent) => this.slots.has(parent)))
    return { ...options, layout: { ...layout, nodes } }
  }
}

/** The paths above `path`, without that of the document. */
function pathsAbove(path: string): string[] {
  const above: string[] = []
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) above.push(path.slice(0, at))
  return above
}
