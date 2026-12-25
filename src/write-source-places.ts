// C2-X-023, C2-X-049, C2-W-006: an inline source form that does not read back at its place gives way to the fallback. The
// fallback is put into the list of its parent before the write, so it is escaped as any other content there.
import { spliceAll } from './arrays.ts'
import {
  type BlockExtensionNode, childNodes, type DocumentNode, forEachSlot,
  type InlineExtensionNode, isQualifiedExtension, type Node, type RubyNode,
} from './ast.ts'
import { type Diagnostic, type Frame, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { codePointBefore, isWordCharacter } from './unicode.ts'
import { braceBlock } from './write-attributes.ts'
import { isEmptyLeaf } from './write-leaf-end.ts'
import { holdsNothing, omittedPair } from './write-pairs.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { markPlacedBreak } from './write-snippet-lines.ts'
import { CELL_PIPE, ESCAPED_PIPE, MARK } from './write-tables.ts'
import { fallbackLoss, lossOf } from './write-state.ts'
import type { WriteOptions } from './write.ts'

export function hasInlineSource(node: Node): node is InlineExtensionNode {
  return node.type === 'inline_extension' && isQualifiedExtension(node) && node.source?.form === 'inline'
}

/** The inline source form of an extension. */
export function sourceForm(source: { name: string, body: string }): string {
  return `:${source.name}[${source.body}]`
}

/** An escaped character, a code span, a backtick run without a closing run, or a pipe that a cell would end at. */
const PIPE_PLACES = /\\[^]|(`+)(?!`)[^]*?[^`]\1(?!`)|`+|\|/gu

/** `form` as it is written. C2-W-098: in a cell each pipe outside a code span takes a backslash. */
export function placedForm(form: string, inCell: boolean): string {
  if (!inCell || !form.includes(CELL_PIPE)) return form
  return form.replace(PIPE_PLACES, (part) => part === CELL_PIPE ? ESCAPED_PIPE : part)
}

/** C2-A-175: whether an inline extension has no inline source, so its fallback is written. */
function lacksInlineSource(node: Node): node is InlineExtensionNode {
  return node.type === 'inline_extension' && isQualifiedExtension(node) && node.source?.form !== 'inline'
}

/** C2-W-116: whether `node` is a pair or small caps that is left out where its content is. An attribute block is written. */
function needsContent(node: Node): boolean {
  return node.type === 'small_caps' || (Object.hasOwn(MARK, node.type) && braceBlock(node) === '')
}

/** Whether the writer puts nothing or other nodes in the place of `node`, whatever stands beside it. */
export function givesWay(node: Node): boolean {
  return lacksInlineSource(node) || (childNodes(node).every(holdsNothing) && needsContent(node))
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
  // C2-W-116: a pair without content is not written.
  if (needsContent(node) && childNodes(node).length === 0) return before
  if (node.type === 'citation_group') return endsInWord(node.raw, before)
  if (node.type === 'abbreviation') return endsInWord(node.key, before)
  // The colon of a text can take a backslash, the one of a symbol cannot.
  return node.type === 'symbol'
}

/** Whether `node` gives nothing to its place, only its loss. */
function writesNothing(node: Node): boolean {
  return givesWay(node) && contentInPlace(node)[1].length === 0
}

/** The nodes that write nothing between a blank and the end of its line. The writer reports that blank where they stay. */
function blankHolders(nodes: readonly Node[]): ReadonlySet<Node> {
  const holders = new Set<Node>()
  let run: Node[] = []
  let blank = false
  const endLine = (): void => { if (blank) for (const node of run) holders.add(node) }
  for (const node of nodes) {
    if (writesNothing(node)) {
      if (blank) run.push(node)
      continue
    }
    if (node.type === 'soft_break' || node.type === 'hard_break') endLine()
    blank = node.type === 'text' && /[ \t]$/u.test(node.value)
    run = []
  }
  endLine()
  return holders
}

/** Slots that Carve source has no place for, so what they hold is lost with them. */
const UNWRITTEN_SLOTS = new Set(['longDescription', 'short'])

export function isWrittenSlot(node: Node, step: string): boolean {
  if (node.type === 'citation_group') return false
  // The title of a code block is written as text.
  if (node.type === 'code_block' && step === 'title') return false
  return !step.startsWith('metadata/') && !UNWRITTEN_SLOTS.has(step) && (node.type !== 'include' || step === 'caption')
}

/** Whether a node that `step` leads to from `parent` is written. The content of an extension is never settled from here. */
export function isWrittenBelow(parent: Node, step: string): boolean {
  return !isQualifiedExtension(parent) && isWrittenSlot(parent, step.replace(/\/\d+$/u, ''))
}

/** A walk over what the writer writes of a tree, in which `refused` holds the paths of the nodes that give their content or nothing. */
class SourcePlaces {
  private readonly document: DocumentNode
  private readonly refused: Set<string>

  constructor(document: DocumentNode, refused: Set<string>) {
    this.document = document
    this.refused = refused
  }

  /** Refuses each inline source that starts nothing where it stands, and each node that gives way anywhere. */
  refuse(): void {
    this.slots(this.document, '')
  }

  private slots(node: Node, path: string): void {
    forEachSlot(node, (children, step) => {
      if (isWrittenSlot(node, step)) this.list(children, `${path}/${step}`, false)
    }, undefined, this.document.extensions)
  }

  /** Whether no source form starts behind the last of `nodes`. A single slot holds a caption, whose path has no index. */
  private list(nodes: readonly Node[], path: string, before: boolean): boolean {
    let closed = before
    const holders = blankHolders(nodes)
    nodes.forEach((node, at) => {
      const place = node.type === 'caption' ? path : `${path}/${at}`
      if (givesWay(node) && !holders.has(node)) this.refused.add(place)
      closed = this.sibling(node, place, closed)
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

/** Adds to `refused` the paths of the inline sources of `document` that start nothing where they stand, and of the nodes that give way. */
export function refusePlaces(document: DocumentNode, refused: Set<string>): void {
  new SourcePlaces(document, refused).refuse()
}

/** What stands in the place of a refused `node`, with the slot it comes from. */
function contentInPlace(node: Node): readonly [slot: string, content: readonly Node[]] {
  if (node.type === 'inline_extension' && node.fallback !== undefined) return ['fallback', node.fallback]
  const children = childNodes(node)
  return ['children', needsContent(node) && children.every(holdsNothing) ? [] : children]
}

function withoutSource(node: BlockExtensionNode | InlineExtensionNode): Node {
  const { source: _source, attrs: _attrs, lang: _lang, dir: _dir, ...rest } = node
  return rest
}

function isLeftOut(node: Node): boolean {
  return omittedPair(node) || ((node.type === 'heading' || node.type === 'definition_term') && isEmptyLeaf(node.children))
}

/** Whether a node around the one of `frame` is left out, whose loss covers what it holds. */
function inOmitted(frame: Frame): boolean {
  for (let above = frame.above; above !== null; above = above.above) if (isLeftOut(above.node)) return true
  return false
}

/** A copy of a tree in which each refused inline node is replaced by its fallback, or left out where it has no content. */
export class PlacedFallbacks {
  readonly document: DocumentNode
  private readonly source: DocumentNode
  private readonly refused: ReadonlySet<string>
  /** For each list that holds a fallback, the steps that led to its nodes. */
  private readonly steps = new Map<readonly Node[], string[]>()
  /** By the path of such a list in `source`, the new place of each node that stays. */
  private readonly moved = new Map<string, Map<string, string>>()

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

  private isRefused(node: Node, path: string): boolean {
    return (hasInlineSource(node) || givesWay(node)) && this.refused.has(path)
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
      const [field, content] = contentInPlace(node)
      const inner = this.steps.get(content)
      content.forEach((_, index) => { steps.push(`${at}/${field}/${inner?.[index] ?? index}`) })
      return [...content]
    })
    // A list without content is a loss of its host, so a node that gives nothing stays as its own loss.
    const [first] = list
    if (filled.length === 0 && first !== undefined) {
      filled.push(isQualifiedExtension(first) ? withoutSource(first) : first)
      steps.push('0')
    }
    markPlacedBreak(list, filled)
    spliceAll(list, 0, list.length, filled)
    this.steps.set(list, steps)
    this.moved.set(slot, new Map(steps.map((step, at) => [step, `${at}`])))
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
      if (entry.code === 'structure-unspellable') reported.add(entry.path)
    }
    const lost: Diagnostic[] = []
    const covered = new Set<string | undefined>()
    walkPlaces(this.source, (frame, ordinal) => {
      if (!hasInlineSource(frame.node) && !givesWay(frame.node)) return
      const place = placeOf(frame, ordinal)
      if (!this.refused.has(place.pointer)) return
      if (inOmitted(frame)) covered.add(place.pointer)
      if (covered.has(place.pointer) || reported.has(place.pointer)) return
      const entry = isQualifiedExtension(frame.node) ? fallbackLoss(frame.node) : lossOf(frame.node, null)
      placeAt(entry, frame.node, place, '')
      lost.push(entry)
    })
    return inDocumentOrder(this.source, [...lost, ...diagnostics.filter(({ path }) => !covered.has(path))])
  }

  /** The path in the written tree of `path` in the source tree, or null for a node that a fallback replaced. */
  private writtenPath(path: string): string | null {
    let read = ''
    let written = ''
    for (const token of path.split('/').slice(1)) {
      const moved = this.moved.get(read)
      const step = moved === undefined ? token : moved.get(token)
      if (step === undefined) return null
      read += `/${token}`
      written += `/${step}`
    }
    return written
  }

  /** `options` with the layout facts at the paths of the written tree. */
  options(options: WriteOptions | undefined): WriteOptions | undefined {
    const layout = options?.layout
    if (layout === undefined) return options
    const nodes = layout.nodes.flatMap((entry) => {
      const path = this.writtenPath(entry.path)
      if (path === null) return []
      if (entry.wraps === undefined) return [{ ...entry, path }]
      const wraps = entry.wraps.flatMap((wrap) => {
        const place = this.writtenPath(wrap.path)
        return place === null ? [] : [{ ...wrap, path: place }]
      })
      return [{ ...entry, path, wraps }]
    })
    return { ...options, layout: { ...layout, nodes } }
  }
}
