// C2-N-098: the labels of the notes in an export, whose notes share one name space over all included files.
import {
  type BlockExtensionNode, type FootnoteNode, type FootnoteRefNode, forEachSlot, type InlineExtensionNode, type Node, SOURCE_ORDER
} from '../ast.ts'
import { COPY_SCOPE } from '../snippet-marks.ts'
import type { Exporter } from './common.ts'
import { listTableCaption, listTableRows } from './list-table.ts'

export interface NoteLabels {
  /** The definitions the export writes, in source order. */
  definitions: readonly FootnoteNode[]
  /** The definitions in the order they take their labels: the referenced ones by first reference, then the others. */
  ordered: readonly FootnoteNode[]
  /** The definitions that a reference reaches. */
  referenced: ReadonlySet<Node>
  /** The label of a definition or of a reference, undefined for a reference that finds no note. */
  labelOf: (node: FootnoteNode | FootnoteRefNode) => string | undefined
}

/** C2-N-055: the notes of one file, and the scope of the file that includes it. */
interface FileScope {
  outer: FileScope | null
  notes: Map<string, FootnoteNode>
}

interface Place { node: Node, scope: FileScope }

/** The child lists of an extension that the export writes; the caption of a list table comes first (C2-H-087). */
function extensionLists(x: Exporter, node: BlockExtensionNode | InlineExtensionNode): (readonly Node[])[] {
  if (node.type === 'inline_extension') {
    return [node.name.includes('.') && node.fallback !== undefined ? node.fallback : node.children]
  }
  if (x.target === 'markdown' && listTableRows(node) !== undefined) return [node.slots?.['caption'] ?? [], node.slots?.['rows'] ?? []]
  return [x.target === 'markdown' ? [] : listTableCaption(node), node.fallback.length > 0 ? node.fallback : node.children]
}

/** The lists below a node that the export writes, in source order. */
export function writtenLists(x: Exporter, node: Node): (readonly Node[])[] {
  if (node.type === 'block_extension' || node.type === 'inline_extension') return extensionLists(x, node)
  if (node.type === 'include' && node.children !== undefined) return [node.children]
  if (node.type === 'snippet_definition') return []
  const lists: (readonly Node[])[] = []
  forEachSlot(node, (nodes, path) => { if (!path.startsWith('metadata/')) lists.push(nodes) }, SOURCE_ORDER)
  return lists
}

class NoteCollector {
  readonly definitions: FootnoteNode[] = []
  /** The definitions that the walk or a reference reached; an include in a duplicate definition holds others. */
  private readonly written = new Set<Node>()
  private readonly x: Exporter
  private readonly scopes = new Map<Node, FileScope>()
  /** The scope of each expanded include. */
  private readonly included = new Map<Node, FileScope>()
  private readonly targets = new Map<Node, FootnoteNode>()
  /** The notes in the order of their first reference (C2-H-087), whose content follows the body. */
  private readonly queue: Place[] = []
  private readonly queued = new Set<Node>()
  private walked = 0

  /** Whether every include has its scope. */
  private read = false
  private top: FileScope = { outer: null, notes: new Map() }
  private readonly captionsLast: boolean

  constructor(x: Exporter, captionsLast: boolean) {
    this.x = x
    this.captionsLast = captionsLast
  }

  collect(): NoteLabels {
    const { document } = this.x
    this.top = this.fileScope(document.children, null)
    this.walk(document, this.top)
    this.walkQueue()
    const referenced = new Set<FootnoteNode>(this.targets.values())
    // The references in a note that nothing uses reach their notes too, but use none. An include in it adds definitions.
    for (const definition of this.definitions) {
      this.enqueue(definition, this.scopes.get(definition)!)
      this.walkQueue()
    }
    const definitions = this.inDocumentOrder()
    const ordered = [...new Set([...referenced, ...definitions])]
    const labels = noteLabels(ordered)
    return {
      definitions, ordered, referenced,
      labelOf: (node) => {
        const definition = node.type === 'footnote' ? node : this.targets.get(node)
        return definition === undefined ? undefined : labels.get(definition)
      },
    }
  }

  private fileScope(children: readonly Node[], outer: FileScope | null): FileScope {
    const scope: FileScope = { outer, notes: new Map() }
    for (const child of children) {
      if (child.type !== 'footnote' || scope.notes.has(child.key) || this.x.hiddenNotes.has(child)) continue
      scope.notes.set(child.key, child)
      this.scopes.set(child, scope)
    }
    return scope
  }

  private includeScope(include: Node, children: readonly Node[], outer: FileScope): FileScope {
    const known = this.included.get(include)
    if (known !== undefined) return known
    const scope = this.fileScope(children, outer)
    this.included.set(include, scope)
    return scope
  }

  /** C2-N-092: a snippet copy reads the notes of the file of its definition, whose include may stand behind it. */
  private copyScope(node: Node): FileScope | undefined {
    const origin = COPY_SCOPE.get(node)
    if (origin === undefined || origin === null) return origin === null ? this.top : undefined
    if (!this.included.has(origin) && !this.read) this.readIncludes()
    return this.included.get(origin)
  }

  private readIncludes(): void {
    this.read = true
    const pending: Place[] = [{ node: this.x.document, scope: this.top }]
    for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
      if (place.node.type !== 'text') this.push(pending, place.node, place.scope)
    }
  }

  private enqueue(node: Node, scope: FileScope): void {
    if (this.queued.has(node)) return
    this.queued.add(node)
    this.queue.push({ node, scope })
  }

  private walkQueue(): void {
    for (; this.walked < this.queue.length; this.walked++) {
      const { node, scope } = this.queue[this.walked]!
      this.walkChildren(node, scope)
    }
  }

  /** The definitions as they stand in the document; the walk meets those inside a note after the body. */
  private inDocumentOrder(): FootnoteNode[] {
    const found: FootnoteNode[] = []
    const pending: Place[] = [{ node: this.x.document, scope: this.top }]
    for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
      if (place.node.type === 'text') continue
      if (place.node.type === 'footnote' && this.written.has(place.node)) found.push(place.node)
      this.push(pending, place.node, place.scope)
    }
    return found
  }

  private lists(node: Node): (readonly Node[])[] {
    // Markdown writes no long description, so its references do not count for the order on the page.
    if (this.captionsLast && node.type === 'image') return []
    const lists = writtenLists(this.x, node)
    const isSwapped = this.captionsLast && lists.length === 2
      && (node.type === 'block_extension' || node.type === 'div') && listTableRows(node) !== undefined
    return isSwapped ? lists.reverse() : lists
  }

  private walkChildren(note: Node, scope: FileScope): void {
    for (const list of this.lists(note)) for (const node of list) this.walk(node, scope)
  }

  /** Visits the nodes below `root` in source order; a stack, since a supplied tree may be deeper than the call stack. */
  private walk(root: Node, from: FileScope): void {
    const pending: Place[] = [{ node: root, scope: from }]
    for (let place = pending.pop(); place !== undefined; place = pending.pop()) {
      const { node } = place
      if (node.type === 'text') continue
      const scope = this.copyScope(node) ?? place.scope
      if (node.type === 'footnote') {
        if (!this.scopes.has(node)) continue
        this.definitions.push(node)
        this.written.add(node)
      } else if (node.type === 'footnote_ref') this.reach(node, scope)
      else if (node.type === 'inline_footnote') this.enqueue(node, scope)
      else this.push(pending, node, scope)
    }
  }

  private push(pending: Place[], node: Node, outer: FileScope): void {
    const scope = node.type === 'include' && node.children !== undefined ? this.includeScope(node, node.children, outer) : outer
    const lists = this.lists(node)
    for (let list = lists.length - 1; list >= 0; list--) {
      const nodes = lists[list]!
      for (let at = nodes.length - 1; at >= 0; at--) pending.push({ node: nodes[at]!, scope })
    }
  }

  private reach(node: FootnoteRefNode, scope: FileScope): void {
    // Resolution does not number the slots of a claimed list table.
    let definition = this.x.resolution.noteOf.get(node)?.definition ?? undefined
    for (let file: FileScope | null = scope; definition === undefined && file !== null; file = file.outer) {
      definition = file.notes.get(node.key)
    }
    if (definition === undefined) return
    this.targets.set(node, definition)
    this.written.add(definition)
    this.enqueue(definition, this.scopes.get(definition) ?? scope)
  }
}

/** The first note keeps its label; a later one takes the first of `-2`, `-3`, ... that no note has, written or generated. */
function noteLabels(ordered: readonly FootnoteNode[]): Map<Node, string> {
  const authored = new Set(ordered.map((definition) => definition.key))
  const counts = new Map<string, number>()
  const generated = new Set<string>()
  const labels = new Map<Node, string>()
  for (const definition of ordered) {
    const { key } = definition
    let count = counts.get(key) ?? 0
    let label = key
    if (count > 0) {
      do label = `${key}-${++count}`
      while (authored.has(label) || generated.has(label))
      generated.add(label)
    }
    counts.set(key, Math.max(count, 1))
    labels.set(definition, label)
  }
  return labels
}

/**
 * The labels of the notes of a document that holds an included file; without one every note keeps its own. Markdown
 * writes the caption of a list table behind its rows, the order that `captionsLast` reads the references in.
 */
export function collectNoteLabels(x: Exporter, captionsLast = false): NoteLabels {
  return new NoteCollector(x, captionsLast).collect()
}
