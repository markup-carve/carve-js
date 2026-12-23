// C2-W-006: which inline source forms the written text of the whole output does not give back.
import { type DocumentNode, type InlineExtensionNode, isInlineParent, type Node, nodeAt } from './ast.ts'
import { readCore } from './core-read.ts'
import { type Diagnostic, placeOf, walkPlaces } from './diagnostics.ts'
import { braceBlock } from './write-attributes.ts'
import { hasInlineSource, isWrittenBelow } from './write-source-places.ts'
import { holdsFallback } from './write-state.ts'
import { sameStructure } from './write-structure.ts'
import type { WriteOutput } from './write.ts'

function count(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

/** A cell puts a backslash before a pipe, so none counts there. */
function formKey(form: string): string {
  return form.replace(/\\+\|/gu, '|')
}

function writtenForm(node: InlineExtensionNode): string {
  return formKey(`:${node.source?.name ?? ''}[${node.source?.body ?? ''}]${braceBlock(node)}`)
}

/** The inline extensions that `text` holds, by the form they are written in there. */
function formsIn(text: string): Map<string, Node[]> {
  const forms = new Map<string, Node[]>()
  const bytes = new TextEncoder().encode(text)
  const decoder = new TextDecoder()
  walkPlaces(readCore(text), ({ node }) => {
    if (node.type === 'inline_extension' && node.pos !== undefined) {
      const form = formKey(decoder.decode(bytes.subarray(node.pos.startOffset, node.pos.endOffset)))
      const nodes = forms.get(form)
      if (nodes === undefined) forms.set(form, [node])
      else nodes.push(node)
    }
  })
  return forms
}

/** How many of `read`, all written like the source of `node`, hold its content. C2-I-089: a note reads a caret pair as text. */
function intactForms(node: InlineExtensionNode, read: readonly Node[], readAlone: SourceJudgment['readAlone']): number {
  const core = readAlone(node)
  return core === undefined ? read.length : read.filter((other) => sameStructure([core], [other])).length
}

/** The source forms that the text of a write gives back fewer times than its tree holds them. */
class MissingForms {
  /** How often each form stands in the text with the content that its source reads as on its own. */
  private readonly read = new Map<string, number>()
  private readonly wanted = new Map<string, number>()
  private readonly order: { form: string, path: string }[] = []

  constructor(document: DocumentNode, text: string, refused: ReadonlySet<string>, readAlone: SourceJudgment['readAlone']) {
    const forms = formsIn(text)
    walkPlaces(document, (frame, ordinal) => {
      frame.mark = frame.above === null || (frame.above.mark && isWrittenBelow(frame.above.node, frame.step))
      if (!frame.mark || !hasInlineSource(frame.node)) return
      const { pointer } = placeOf(frame, ordinal)
      if (refused.has(pointer)) return
      const form = writtenForm(frame.node)
      if (!this.wanted.has(form)) this.read.set(form, intactForms(frame.node, forms.get(form) ?? [], readAlone))
      count(this.wanted, form)
      this.order.push({ form, path: pointer })
    })
  }

  /** The places of the forms on one line that the text does not hold at all. A container can change any other form. */
  absent(): string[] {
    return this.order.filter(({ form }) => !form.includes('\n') && this.read.get(form) === 0).map(({ path }) => path)
  }

  has(node: InlineExtensionNode): boolean {
    const form = writtenForm(node)
    return (this.read.get(form) ?? 0) < (this.wanted.get(form) ?? 0)
  }
}

/** Whether an extension with an inline source stands at `path`. */
export function isInlineSourceAt(document: DocumentNode, path: string): boolean {
  const node = nodeAt(document, path)
  return node !== null && hasInlineSource(node)
}

/** The path of the leaf block that holds the inline content at `path`. */
function leafPath(document: DocumentNode, path: string): string {
  for (let end = path.indexOf('/', 1); end > 0; end = path.indexOf('/', end + 1)) {
    const node = nodeAt(document, path.slice(0, end))
    if (node !== null && isInlineParent(node)) return path.slice(0, end)
  }
  return path
}

interface Loss {
  path: string
  node: Node
  /** The fallback of the node stands in the text. */
  fallback: boolean
}

function losses(document: DocumentNode, diagnostics: readonly Diagnostic[], refused: ReadonlySet<string>): Loss[] {
  return diagnostics.flatMap((entry) => {
    if (entry.code !== 'structure-unspellable' || entry.path === undefined || refused.has(entry.path)) return []
    const node = nodeAt(document, entry.path)
    return node === null ? [] : [{ path: entry.path, node, fallback: holdsFallback(entry) }]
  })
}

/** The first path of each leaf: a source that does not read back can take the text of those behind it. */
function firstOfLeaves(document: DocumentNode, paths: readonly string[]): string[] {
  const first = new Map<string, string>()
  for (const path of paths) {
    const leaf = leafPath(document, path)
    if (!first.has(leaf)) first.set(leaf, path)
  }
  return [...first.values()]
}

/** How a write is judged. */
export interface SourceJudgment {
  /** What the source of an extension reads as on its own, without its matcher. */
  readAlone: (node: InlineExtensionNode) => Node | undefined
  /** Whether each leaf gives up all of its missing sources, or one. */
  all: boolean
}

/**
 * The sources that the text does not hold, or else the reported ones that stand there too few times. A lost sibling can
 * shift the comparison, so a report alone proves nothing.
 */
function missingSources(document: DocumentNode, text: string, reported: readonly Loss[], refused: ReadonlySet<string>,
  { readAlone, all }: SourceJudgment): string[] {
  const missing = new MissingForms(document, text, refused, readAlone)
  const absent = missing.absent()
  const paths = absent.length > 0 ? absent
    : reported.flatMap(({ path, node }) => hasInlineSource(node) && missing.has(node) ? [path] : [])
  return all ? paths : firstOfLeaves(document, paths)
}

/**
 * The places of the inline sources outside `refused` that the written text does not give back. A fallback shifts the
 * comparison of what follows it, so the sources that do not read back alone go before those that fail at their place.
 */
export function unreadSources(document: DocumentNode, { source, diagnostics }: WriteOutput, refused: ReadonlySet<string>,
  judgment: SourceJudgment): string[] {
  if (diagnostics.every(({ path }) => path !== undefined && refused.has(path))) return []
  const lost = losses(document, diagnostics, refused)
  const inline = lost.filter(({ node }) => hasInlineSource(node))
  const alone = inline.filter(({ fallback }) => fallback).map(({ path }) => path)
  const unread = alone.length > 0 ? alone : missingSources(document, source, inline, refused, judgment)
  // A lost block is walked into only when its fallback is written again for an inline source.
  return unread.length === 0 ? unread
    : [...unread, ...lost.flatMap(({ path, node, fallback }) => fallback && !hasInlineSource(node) ? [path] : [])]
}
