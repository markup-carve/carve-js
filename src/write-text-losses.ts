// C2-W-117, C2-W-124: losses that no comparison names on its own: texts that read back changed beside another loss, and
// what a line end takes. Only nodes that stand in the source are reported.
import { childNodes, type DocumentNode, type ExtensionDeclaration, forEachSlot, inlineTitleOf, isBreak, isInlineParent,
  isQualifiedExtension, type Node, pointerToken, type TableNode, type TextNode, writtenCaption } from './ast.ts'
import { nodeAtPointer } from './annotation-text.ts'
import { pushAll } from './arrays.ts'
import { addFinding, type Diagnostic, standIn } from './diagnostics.ts'
import { declarationOf } from './extensions/declaration.ts'
import type { ExtensionDefinition } from './extensions/types.ts'
import { CommentedNodes, intactNodes, type Loss, type Placed, type Slots } from './write-comment-losses.ts'
import { isIgnoredData, ownData } from './write-compare-values.ts'
import { contentLength } from './write-leaf-end.ts'
import { loseCrossedMarks } from './write-line-marks.ts'
import { parseWritten } from './write-readback.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { holdsFallback, type LayoutWriter, lose, type ReadbackWriter, type RepairWriter } from './write-state.ts'
import type { LineEndLosses } from './write-trim.ts'
import { withoutUnpairedSurrogates } from './unicode.ts'

type ReadbackLosses = RepairWriter & ReadbackWriter & Pick<LayoutWriter, 'delimitedTables'>

/** C2-A-175: the wrappers that are written as their content alone, so a lost one still writes its texts. */
const FLATTENED: ReadonlySet<Node['type']> = new Set(['small_caps', 'ruby', 'ruby_pair'])

/** The slots of `node` that the writer wrote; an extension writes its source or its fallback (C2-W-116). */
function writtenSlots(node: Node, fallbacks: ReadonlySet<Node | null>, document: DocumentNode): (readonly Node[])[] {
  const slots: (readonly Node[])[] = []
  const extension = isQualifiedExtension(node)
  const usesFallback = fallbacks.has(node)
  const only = usesFallback && 'fallback' in node && node.fallback !== undefined ? 'fallback' : 'children'
  forEachSlot(node, (children, step) => {
    if (!isWrittenSlot(node, step) || (extension && !(usesFallback && step === only))) return
    slots.push(children)
  }, undefined, document.extensions ?? [])
  // The caption of a code block that an extension stands for follows the source of the extension.
  const caption = extension && !usesFallback ? writtenCaption(node) : undefined
  if (caption !== undefined) slots.push([caption])
  return slots
}

/** The lost extensions whose fallback stands in the source. */
function writtenFallbacks(w: RepairWriter): Set<Node | null> {
  return new Set(w.losses.nodes.filter((_, at) => {
    const entry = w.losses.entries[at]
    return entry !== undefined && holdsFallback(entry)
  }))
}

/** Reports the loss of each node of `parts` at the node it is a part of, once for all its parts. */
export function losePartsAsOne(w: RepairWriter, parts: ReadonlySet<Node>): void {
  const { entries, nodes, steps } = w.losses
  if (parts.size === 0 || !nodes.some((node) => node !== null && parts.has(node))) return
  w.losses.entries = []
  w.losses.nodes = []
  const lost: [Node, string | null][] = []
  entries.forEach((entry, at) => {
    const node = nodes[at] ?? null
    if (node === null || !parts.has(node)) addFinding(w.losses, node, entry)
    // The space for a snippet break is no text of the tree, and the break is reported by itself.
    else if (node.type !== 'text' || !isBreak(standIn(node))) lost.push([standIn(node), steps?.get(entry)?.slice(1) ?? null])
  })
  for (const [node, field] of lost) lose(w, node, field)
}

/** Reports what the line ends of the written nodes took from the tree. */
export function loseLineEnds(w: RepairWriter, document: DocumentNode, lost: LineEndLosses): void {
  if (lost.length === 0) return
  const fallbacks = writtenFallbacks(w)
  const written = new Set<Node>()
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    written.add(node)
    for (const children of writtenSlots(node, fallbacks, document)) pushAll(pending, children)
  }
  for (const [node, field] of lost) if (written.has(node)) lose(w, node, field)
  dropCoveredFields(w, new Set(lost.flatMap(([node, field]) => field === null ? [node] : [])))
}

/** Takes back the field of a text that stands for one of `gone`: the loss of that node covers it. */
function dropCoveredFields(w: RepairWriter, gone: ReadonlySet<Node>): void {
  const { entries, nodes } = w.losses
  const stays = nodes.map((node) => node === null || standIn(node) === node || !gone.has(standIn(node)))
  if (!stays.includes(false)) return
  w.losses.entries = entries.filter((_, at) => stays[at])
  w.losses.nodes = nodes.filter((_, at) => stays[at])
}

/**
 * Reports each written text that holds a line feed, which reads back as two nodes, each node that a line comment takes
 * in, and each soft break that ends its block, except those that read back unchanged and the nodes in `compared` that no
 * delimited table holds. A write without a loss holds none. The lost nodes `inCaptions` still count as nodes that the
 * source should give, since the comparison goes by number.
 */
export function loseChangedTexts(w: ReadbackLosses, document: DocumentNode, source: string,
  compared: ReadonlySet<Node>, inCaptions?: ReadonlySet<Node>): void {
  if (w.losses.entries.length === 0 || w.losses.entries.some((entry) => entry.code === 'writer-refused')) return
  const lost = new Set(w.losses.nodes.map((node) => node === null ? null : standIn(node)))
  const fallbacks = writtenFallbacks(w)
  const slots = (node: Node) => writtenSlots(node, fallbacks, document)
  const flattened = (node: Node) => FLATTENED.has(node.type) || fallbacks.has(node)
  const lostWhole = wholeComments(w)
  const commented = (children: readonly Node[], onOneLine: boolean) =>
    new CommentedNodes(w, slots, flattened, lostWhole, onOneLine).read(children)
  const gone = new Set(w.losses.nodes.flatMap((node, at) => node === null || holdsField(w, at) ? [] : [standIn(node)]))
  const changed: Loss[] = []
  for (const [node, depth] of writtenNodes(document, slots, (each) => gone.has(each) && !flattened(each))) {
    if (holdsLineFeed(node)) changed.push([node, 'value'])
    if (depth === 0) pushAll(changed, leafLosses(node, slots, commented))
  }
  const tables = changed.some(([node]) => holdsLineFeed(node)) ? delimitedTexts(document, slots, w.delimitedTables) : []
  const cells = new Set<Node>(tables.flatMap(({ texts }) => texts))
  // A cell that reads back in its own group can still be lost to a block of another one.
  const found = changed.filter(([node]) => !lost.has(node) && (cells.has(node) || !compared.has(node)))
  const counted = inCaptions === undefined ? lost
    : new Set([...lost].filter((node) => node === null || !inCaptions.has(node)))
  let parsed: DocumentNode | undefined
  const read = () => writtenNodes(parsed ??= parseWritten(w, source), childSlots, () => false)
  const intact = intactNodes(found.flatMap(([node, field]) => field === null ? [node] : []),
    () => writtenNodes(document, slots, () => false), counted, read)
  const intactCells = found.some(([node]) => cells.has(node)) ? intactCellTexts(tables, lost, read) : new Set<Node>()
  for (const [node, field] of found) if (!intact.has(node) && !intactCells.has(node)) lose(w, node, field)
  loseCrossedMarks(w, document, source)
}

function holdsLineFeed(node: Node): node is TextNode {
  return node.type === 'text' && node.value.includes('\n')
}

/** C2-W-066: a delimited table by the text of its rows, and its texts with a line feed, which no other text keeps. */
interface CellTexts {
  key: string
  texts: TextNode[]
}

function cellTexts(table: TableNode, slots: Slots): CellTexts {
  const texts: TextNode[] = []
  const rows = table.children.flatMap((group) => group.type === 'comment' ? [] : group.children)
    .map((row) => row.type === 'comment' ? [] : row.children.map((cell) => {
      let content = ''
      for (const [node] of writtenNodes(cell, slots, () => false)) {
        if (node.type !== 'text') continue
        content += readValue(node)
        if (holdsLineFeed(node)) texts.push(node)
      }
      return content
    }))
  return { key: JSON.stringify(rows), texts }
}

function delimitedTexts(document: DocumentNode, slots: Slots, tables: ReadonlySet<Node>): CellTexts[] {
  const found: CellTexts[] = []
  for (const [table] of writtenNodes(document, slots, () => false)) {
    if (table.type === 'table' && tables.has(table)) found.push(cellTexts(table, slots))
  }
  return found
}

/** C2-B-010, C2-B-218: the value that a quoted cell with `value` reads back as. A lone CR is no line end. */
function readValue({ value }: TextNode): string {
  return withoutUnpairedSurrogates(value.replaceAll('\r\n', '\n').replaceAll('\0', '\uFFFD'))
}

/**
 * The texts of the delimited `tables` that read back unchanged: the source gives their value, or their table, as often
 * as the tree holds it. A text that reads back changed gives a value too, so it counts, also where it is `lost` already.
 */
function intactCellTexts(tables: readonly CellTexts[], lost: ReadonlySet<Node | null>,
  read: () => Iterable<Placed>): ReadonlySet<Node> {
  const missing = new Map<string, number>()
  const count = (key: string, by: number) => { missing.set(key, (missing.get(key) ?? 0) + by) }
  for (const { key, texts } of tables) {
    count(key, 1)
    for (const text of texts) if (!lost.has(text) || readValue(text) !== text.value) count(readValue(text), 1)
  }
  for (const [table] of read()) {
    if (table.type !== 'table') continue
    const { key, texts } = cellTexts(table, childSlots)
    count(key, -1)
    for (const { value } of texts) count(value, -1)
  }
  const given = (key: string) => (missing.get(key) ?? 0) <= 0
  return new Set(tables.flatMap(({ key, texts }) => {
    const whole = given(key)
    return texts.filter((text) => readValue(text) === text.value && (whole || given(text.value)))
  }))
}

/** Whether the loss `at` is that of a field, whose node is written. */
function holdsField(w: RepairWriter, at: number): boolean {
  const entry = w.losses.entries[at]
  return entry !== undefined && w.losses.steps?.has(entry) === true
}

/** The comments that are lost as nodes, and not only with their value. */
function wholeComments(w: RepairWriter): Set<Node> {
  return new Set(w.losses.nodes.flatMap((node, at) => node?.type === 'comment' && !holdsField(w, at) ? [standIn(node)] : []))
}

/** What the inline content that the block `node` holds itself loses to its line comments and at its end. */
function leafLosses(node: Node, slots: Slots,
  commented: (children: readonly Node[], onOneLine: boolean) => readonly Loss[]): Loss[] {
  // C2-B-135: in a line of a line block the percent signs are text, so they take nothing.
  if (node.type === 'line') return []
  const losses = endingBreaks(node)
  for (const children of slots(node)) {
    if (isInlineParent(node) || children === inlineTitleOf(node)) {
      pushAll(losses, commented(children, node.type === 'snippet_definition'))
    }
  }
  return losses
}

function childSlots(node: Node): (readonly Node[])[] {
  const slots: (readonly Node[])[] = []
  forEachSlot(node, (children) => { slots.push(children) })
  return slots
}

/** Each written node from `root` down outside those that are `skipped`, with the number of inline lists around it. */
function* writtenNodes(root: Node, slots: Slots, skipped: (node: Node) => boolean): Generator<Placed> {
  const pending: Placed[] = [[root, 0]]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, depth] = entry
    if (skipped(node)) continue
    yield entry
    for (const children of slots(node)) {
      const inside = depth > 0 || isInlineParent(node) || children === inlineTitleOf(node) ? depth + 1 : 0
      for (const child of children) pending.push([child, inside])
    }
  }
}

/** C2-W-117: a soft break at the end of a block has nothing to stand before, so it does not read back. */
function endingBreaks(node: Node): Loss[] {
  if (node.type !== 'paragraph' && node.type !== 'heading' && node.type !== 'definition_term') return []
  return node.children.slice(contentLength(node.children)).flatMap((child): Loss[] => child.type === 'soft_break' ? [[child, null]] : [])
}

function rootLoss(field: string, path: string): Diagnostic {
  return { code: 'field-unspellable', severity: 'warning', channel: 'render-loss', message: `Carve source cannot spell ${field}`, path }
}

/** C2-W-011: the fields of the document node, which no source spells, also beside a frontmatter node. */
export function rootMetadataLosses(document: DocumentNode, diagnostics: Diagnostic[]): void {
  // C2-W-158 leaves two fields of one node unordered; they stand in the key order of the tree, as in carve-php.
  for (const [name, value] of Object.entries(document.metadata ?? {})) {
    if (value !== undefined) diagnostics.push(rootLoss(`root metadata.${name}`, `/metadata/${pointerToken(name)}`))
  }
  // C2-W-011, C2-M-074: no source gives the document node a language or a direction (C2-M-004 imports them).
  // C2-W-117: nor attributes (C2-A-027) or a resource manifest (C2-A-131).
  for (const name of ['attrs', 'lang', 'dir', 'resources'] as const) {
    if (document[name] !== undefined) diagnostics.push(rootLoss(`the document ${name}`, `/${name}`))
  }
  for (const name of ownData(document).sort()) diagnostics.push(rootLoss(`root data.${name}`, `/data/${pointerToken(name)}`))
}

/** The names that a node below `document` or the `data` of one uses. C2-W-167: the root `data` gives no declaration back. */
function usedNames(document: DocumentNode): Set<string> {
  const used = new Set<string>()
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isQualifiedExtension(node)) used.add(node.name)
    if (node !== document && node.data !== undefined) for (const name of Object.keys(node.data)) used.add(name)
    if (node.type === 'text' && node.metadata === undefined) continue
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) }, undefined, document.extensions)
  }
  return used
}

/** C2-W-167, C2-A-017: whether a parse with `definitions` declares `entry` as it stands; one without its extension has no say. */
function declaredAgain(entry: ExtensionDeclaration, definitions: readonly ExtensionDefinition[]): boolean {
  const definition = definitions.find(({ name }) => name === entry.name)
  if (definition === undefined) return true
  const again = declarationOf(entry.name, definition.version, definition)
  return again.version === entry.version && again.required === entry.required && again.slots.length === entry.slots.length &&
    again.slots.every((slot, at) => slot === entry.slots[at])
}

/**
 * C2-W-117: the loss of the declared extensions, which no source spells. A parse declares the name of each extension node
 * again (C2-X-002), and what is lost of a node or of its `data` is reported there. C2-A-193 and C2-A-214 ignore their namespaces.
 */
export function declarationLosses(document: DocumentNode, definitions: readonly ExtensionDefinition[] = []): Diagnostic[] {
  const declared = (document.extensions ?? []).filter(({ name, version }) =>
    !(name === 'carve.range' && version === '1') && !isIgnoredData(name))
  if (declared.length === 0) return []
  const used = usedNames(document)
  return declared.some((entry) => !used.has(entry.name) || !declaredAgain(entry, definitions))
    ? [rootLoss('the document extensions', '/extensions')] : []
}

/** The places of those `nodes` that a loss stands at, or at a field of. */
export function placesNamed(document: DocumentNode, diagnostics: readonly Diagnostic[], nodes: ReadonlySet<Node> | undefined): string[] {
  if (nodes === undefined) return []
  return diagnostics.flatMap(({ channel, path = '' }) => channel !== 'render-loss' ? [] :
    [path, path.slice(0, Math.max(0, path.lastIndexOf('/')))].filter((place) => {
      const node = nodeAtPointer(document, place)
      return node !== null && nodes.has(node)
    }))
}

/** Joins each run of texts but those with a text at one of the places `apart`. The joined texts are added to `run`. */
export function joinOf(document: DocumentNode, apart: readonly string[], run: { joined?: Set<Node> }): (texts: readonly Node[]) => boolean {
  const alone = new Set(apart.map((place) => nodeAtPointer(document, place)))
  return (texts) => {
    if (texts.some((text) => alone.has(text))) return false
    for (const text of texts) (run.joined ??= new Set()).add(text)
    return true
  }
}

/** A wrapper whose only written content is one plain line-feed text. */
export function onlyLineFeedLeaf(wrapper: Node): TextNode | null {
  if (wrapper.type === 'document' && wrapper.children.length !== 1) return null
  let at = wrapper
  while (at.type !== 'text') {
    if (!['document', 'paragraph', 'line', 'line_block'].includes(at.type)) return null
    if (Object.keys(at).some(key => !['type', 'children', 'pos', 'astVersion'].includes(key))) return null
    const children = childNodes(at)
    if (children.length !== 1) return null
    at = children[0]!
  }
  if (Object.keys(at).some(key => !['type', 'value', 'pos'].includes(key))) return null
  return at.value.trim() === '' ? null : at
}
