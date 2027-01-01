// C2-W-006: which inline source forms the written text of the whole output does not give back.
import { type DocumentNode, type InlineExtensionNode, isInlineParent, isQualifiedExtension, type Node, nodeAt } from './ast.ts'
import { treesEqual } from './ast-json.ts'
import { readCore } from './core-read.ts'
import { type Diagnostic, type Frame, placeOf, walkPlaces } from './diagnostics.ts'
import { braceBlock } from './write-attributes.ts'
import { hasInlineSource, isWrittenBelow, placedForm, sourceForm } from './write-source-places.ts'
import { holdsFallback } from './write-state.ts'
import { sameStructure } from './write-structure.ts'
import { CODE_MARK, ESCAPED_PIPE } from './write-tables.ts'
import { spelledBlockStart } from './write-row-ticks.ts'
import type { WriteOutput } from './write.ts'

export interface SourceForms {
  /** What the source of an extension reads as on its own, without its matcher. */
  read: (node: InlineExtensionNode) => Node | undefined
  /** The source of a core extension on its own. */
  write: (node: InlineExtensionNode) => string
}

function count(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

const CELL_FORM = 'cell '

/** A cell reads the backslash before a pipe itself (C2-W-098), so its forms count apart from the same bytes elsewhere. */
function formKey(form: string, inCell: boolean): string {
  return inCell ? CELL_FORM + form : form
}

function isInCell(frame: Frame): boolean {
  for (let above = frame.above; above !== null; above = above.above) if (above.node.type === 'table_cell') return true
  return false
}

function writtenForm(node: InlineExtensionNode, inCell: boolean): string {
  const form = node.source === undefined ? '' : placedForm(sourceForm({ name: node.source.name, body: node.source.body ?? '' }), inCell)
  return formKey(form + braceBlock(node, inCell ? { pipes: true } : undefined), inCell)
}

/** C2-B-169: `form`, read in a cell whose attribute blocks escape their backticks, as a cell without that need writes it. */
function withBareTicks(form: string, node: InlineExtensionNode): string {
  if (!form.includes(CODE_MARK)) return form
  const block = braceBlock(node, { pipes: true })
  const start = spelledBlockStart(form, block)
  return start < 0 ? form : form.slice(0, start) + block
}

/** The inline extensions that `text` holds, by the form they are written in there. */
function formsIn(text: string): Map<string, Node[]> {
  const forms = new Map<string, Node[]>()
  const bytes = new TextEncoder().encode(text)
  const decoder = new TextDecoder()
  walkPlaces(readCore(text), (frame) => {
    const { node } = frame
    if (node.type === 'inline_extension' && node.pos !== undefined) {
      const inCell = isInCell(frame)
      const written = decoder.decode(bytes.subarray(node.pos.startOffset, node.pos.endOffset))
      const form = formKey(inCell ? withBareTicks(written, node) : written, inCell)
      const nodes = forms.get(form)
      if (nodes === undefined) forms.set(form, [node])
      else nodes.push(node)
    }
  })
  return forms
}

/**
 * How many of `read`, all written like the source of `node`, hold its content. C2-I-089: a note reads a caret pair as text.
 * A pipe that took a backslash can stand where a cell keeps that backslash, as in a comment, so there the values count too.
 */
function intactForms(node: InlineExtensionNode, form: string, read: readonly Node[], alone: SourceForms): number {
  const alike = alone.read(node)
  if (alike === undefined) return read.length
  const core = contentOf(alike)
  const escaped = form.startsWith(CELL_FORM) && form.includes(ESCAPED_PIPE)
  return read.map(contentOf).filter((other) => escaped ? treesEqual(core, other) : sameStructure([core], [other])).length
}

/** `node` without its common fields: the ones that source can spell are in the form. */
function contentOf(node: Node): Node {
  return node.type === 'inline_extension' ? { type: node.type, name: node.name, children: node.children } : node
}

interface FormPlace {
  form: string
  name: string | undefined
  path: string
}

/** Which of the unread sources of a leaf give way at once: the first one, all written like it, or all of them. */
export type Reach = 'first' | 'form' | 'all'

/** The source forms that the text of a write gives back fewer times than its tree holds them. */
class MissingForms {
  /** How often each form stands in the text with the content that its source reads as on its own. */
  private readonly read = new Map<string, number>()
  private readonly wanted = new Map<string, number>()
  private readonly order: FormPlace[] = []

  constructor(document: DocumentNode, text: string, refused: ReadonlySet<string>, alone: SourceForms) {
    const forms = formsIn(text)
    const core: (Frame & { node: InlineExtensionNode })[] = []
    walkPlaces(document, (frame, ordinal) => {
      frame.mark = frame.above === null || (frame.above.mark && isWrittenBelow(frame.above.node, frame.step))
      const { node } = frame
      if (!frame.mark || node.type !== 'inline_extension') return
      if (!isQualifiedExtension(node)) core.push({ ...frame, node })
      if (!hasInlineSource(node)) return
      const { pointer } = placeOf(frame, ordinal)
      if (refused.has(pointer)) return
      const form = writtenForm(node, isInCell(frame))
      if (!this.wanted.has(form)) this.read.set(form, intactForms(node, form, forms.get(form) ?? [], alone))
      count(this.wanted, form)
      this.order.push({ form, name: node.source?.name, path: pointer })
    })
    // A core extension written in the same form accounts for one of the readbacks.
    const names = new Set(this.order.map(({ name }) => name))
    for (const frame of core) {
      if (!names.has(frame.node.name)) continue
      const form = formKey(placedForm(alone.write(frame.node), isInCell(frame)), isInCell(frame))
      if (this.wanted.has(form)) count(this.wanted, form)
    }
  }

  /**
   * The places of the forms on one line that the text does not hold at all, with the `reported` ones beside them that
   * stand there too few times. A container can change any other form. Without such a form, all those reported.
   */
  places(document: DocumentNode, reported: ReadonlySet<string>): FormPlace[] {
    const absent = new Set(this.order.filter(({ form }) => !form.includes('\n') && this.read.get(form) === 0))
    const leaves = new Set([...absent].map(({ path }) => leafPath(document, path)))
    return this.order.filter((entry) => absent.has(entry) || (reported.has(entry.path) && this.isShort(entry.form) &&
      (absent.size === 0 || leaves.has(leafPath(document, entry.path)))))
  }

  private isShort(form: string): boolean {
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

/** The paths in each leaf that `reach` takes: a source that does not read back can take the text of those behind it. */
function pathsOfLeaves(document: DocumentNode, places: readonly FormPlace[], reach: Reach): string[] {
  const first = new Map<string, FormPlace>()
  return places.filter((place) => {
    const leaf = leafPath(document, place.path)
    const start = first.get(leaf)
    if (start === undefined) first.set(leaf, place)
    return start === undefined || reach === 'all' || (reach === 'form' && place.form === start.form)
  }).map(({ path }) => path)
}

/**
 * The sources that the text does not hold, or else the reported ones that stand there too few times. A lost sibling can
 * shift the comparison, so a report alone proves nothing.
 */
function missingSources(document: DocumentNode, text: string, reported: readonly Loss[], refused: ReadonlySet<string>,
  alone: SourceForms, reach: Reach): string[] {
  const missing = new MissingForms(document, text, refused, alone)
  return pathsOfLeaves(document, missing.places(document, new Set(reported.map(({ path }) => path))), reach)
}

/**
 * `diagnostics` of a write whose sources outside `refused` all stand in the text, without the reports of those: a loss beside
 * such a source shifts the comparison (C2-W-117).
 */
export function withoutShiftedSources(document: DocumentNode, { source, diagnostics }: WriteOutput, refused: ReadonlySet<string>,
  alone: SourceForms): Diagnostic[] {
  const shifted = losses(document, diagnostics, refused).filter(({ node, fallback }) => hasInlineSource(node) && !fallback)
  if (shifted.length === 0 || missingSources(document, source, shifted, refused, alone, 'all').length > 0) return diagnostics
  const held = new Set(shifted.map(({ path }) => path))
  return diagnostics.filter(({ code, path }) => code !== 'structure-unspellable' || path === undefined || !held.has(path))
}

/**
 * The places of the inline sources outside `refused` that the written text does not give back. A fallback shifts the
 * comparison of what follows it, so the sources that do not read back alone go before those that fail at their place.
 * Of the latter, `reach` says which are given.
 */
export function unreadSources(document: DocumentNode, { source, diagnostics }: WriteOutput, refused: ReadonlySet<string>,
  alone: SourceForms, reach: Reach): string[] {
  if (diagnostics.every(({ path }) => path !== undefined && refused.has(path))) return []
  const lost = losses(document, diagnostics, refused)
  const inline = lost.filter(({ node }) => hasInlineSource(node))
  const replaced = inline.filter(({ fallback }) => fallback).map(({ path }) => path)
  const unread = replaced.length > 0 ? replaced : missingSources(document, source, inline, refused, alone, reach)
  // A lost block is walked into only when its fallback is written again for an inline source.
  return unread.length === 0 ? unread
    : [...unread, ...lost.flatMap(({ path, node, fallback }) => fallback && !hasInlineSource(node) ? [path] : [])]
}
