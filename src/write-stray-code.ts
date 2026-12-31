// C2-W-088: a loss ends the escape rounds of a block, and the backticks of its texts keep the escapes of the last round.
// Two of them can form a span. Such a block is written again with a backslash at every backtick of its texts.
import { buildSource } from './ast-blocks.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import { type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node, nodeAt, type TableRowNode, type TextNode } from './ast.ts'
import { type Diagnostic, inDocumentOrder } from './diagnostics.ts'
import { formKey } from './write-form-tables.ts'
import { joinedCellLosses, lossAt, rowsOf, unnamedSpanLosses, withoutStandingSpans } from './write-joined-cells.ts'
import { withSettledCells } from './write-standing-cells.ts'
import { blockTicksOf, changedLeafLosses } from './write-escaped-ticks.ts'
import { CODE_LIKE, CODE_MARK, ESCAPE_MARK } from './write-tables.ts'
import { isLineComment } from './write-authored-content.ts'
import { unescaped } from './write-live-losses.ts'
import { ByteCursor } from './positions.ts'
import { substringsIn } from './substrings.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { isWrittenSlot } from './write-source-places.ts'

export const FIRST_PRIVATE = 0xe100

interface LossyWrite {
  output: { source: string, diagnostics: readonly Diagnostic[] }
  /** The parse of the source, where a step before has it. */
  read?: DocumentNode
}

type Span = Extract<Node, { type: 'code' | 'raw_inline' | 'literal_inline' | 'math' }>

/** The inline content of a block, or its title. */
interface Leaf {
  children: readonly Node[]
  /** All nodes in it but those that a line comment takes. */
  nodes: Node[]
  /** The nodes behind a line comment on its line, and those around it: no spelling keeps them (C2-I-024). */
  taken: Set<Node>
  /** The table row that it stands in. */
  row: TableRowNode | undefined
  /** Whether it stands in a table with a comment in front of the rows. */
  isSplit: boolean
  /** The texts that can take an escape. The label of a collapsed or shortcut reference is its key. */
  texts: TextNode[]
  /** Those that stand right behind another text. */
  joined: Set<TextNode>
  spans: Span[]
  /** The spelling of each text that the write reports. It keeps the escapes of the reported openers. */
  lost: string[]
  /** The spelling of the other texts, where one is reported. */
  kept: string
}

function isSpan(node: Node): node is Span {
  return CODE_LIKE.has(node.type)
}

/**
 * Whether the source line of the leaf below `block` ends in `node`. A snippet value stands on one line, and in a cell only
 * a hard break ends the line: the other breaks are written as a space.
 */
function endsLine(node: Node, block: Node): boolean {
  if (block.type === 'snippet_definition') return false
  if (block.type === 'cell_paragraph') return node.type === 'hard_break'
  if (isBreak(node)) return true
  return Object.values(node).some((field) => typeof field === 'string' && field.includes('\n'))
}

/**
 * The leaves of `document` by the path of their list, in document order. With `isRead`, it comes from a source, where a line
 * comment holds what it took already.
 */
function leavesOf(document: DocumentNode, isRead = false): Map<string, Leaf> {
  const leaves = new Map<string, Leaf>()
  /** Whether a line comment is open where the walk stands. C2-B-135: in a line block the percent signs are text. */
  let open = false
  let block: Node = document
  function visitInline(node: Node, leaf: Leaf, keyed: boolean, before?: Node): void {
    const isBehind = open
    if (node.type === 'text') {
      if (!keyed) leaf.texts.push(node)
      if (before?.type === 'text') leaf.joined.add(node)
    } else if (isSpan(node)) leaf.spans.push(node)
    const isKeyed = keyed || ('refForm' in node && (node.refForm === 'collapsed' || node.refForm === 'shortcut'))
    forEachSlot(node, (children, step) => {
      const outside = open
      const isWritten = isWrittenSlot(node, step)
      if (!isWritten) open = false
      for (const [at, child] of children.entries()) visitInline(child, leaf, isKeyed, children[at - 1])
      if (!isWritten) open = outside
    })
    if (isBehind || open) leaf.taken.add(node)
    else leaf.nodes.push(node)
    if (isLineComment(node)) open = !isRead && block.type !== 'line'
    else if (endsLine(node, block)) open = false
  }
  function visitBlock(node: Node, path: string, above?: TableRowNode, isBelow = false): void {
    const row = node.type === 'table_row' ? node : above
    const isSplit = isBelow || (node.type === 'table' && node.children[0]?.type === 'comment')
    forEachSlot(node, (children, step, single) => {
      if (step.startsWith('metadata')) return
      const list = `${path}/${step}`
      if (isInlineParent(node) || step === 'title') {
        const leaf: Leaf = {
          children, nodes: [], taken: new Set(), row, isSplit, texts: [], joined: new Set(), spans: [], lost: [], kept: '',
        }
        leaves.set(list, leaf)
        open = false
        block = node
        for (const [at, child] of children.entries()) visitInline(child, leaf, false, children[at - 1])
      } else {
        for (const [at, child] of children.entries()) visitBlock(child, single ? list : `${list}/${at}`, row, isSplit)
      }
    })
  }
  visitBlock(document, '')
  return leaves
}

/** The leaf that holds the node or field at `path`. */
function leafAt(leaves: ReadonlyMap<string, Leaf>, path: string): Leaf | undefined {
  for (let end = path.indexOf('/', 1); end >= 0; end = path.indexOf('/', end + 1)) {
    const leaf = leaves.get(path.slice(0, end))
    if (leaf !== undefined) return leaf
  }
  return undefined
}

/** The leaves that hold the nodes or fields at `paths`, and those below them. */
function leavesAt(leaves: ReadonlyMap<string, Leaf>, paths: ReadonlySet<string>): Set<Leaf> {
  const found = new Set<Leaf>()
  for (const path of paths) {
    const leaf = leafAt(leaves, path)
    if (leaf !== undefined) found.add(leaf)
  }
  for (const [list, leaf] of leaves) if (!found.has(leaf) && isBelow(list, paths)) found.add(leaf)
  return found
}

function isBelow(list: string, paths: ReadonlySet<string>): boolean {
  for (let end = list.lastIndexOf('/'); end >= 0; end = end === 0 ? -1 : list.lastIndexOf('/', end - 1)) {
    if (paths.has(list.slice(0, end))) return true
  }
  return false
}

const holdsMark = ({ texts }: Leaf): boolean => texts.some(({ value }) => value.includes(CODE_MARK))

/** Whether a backtick of a text stands behind a line comment, which takes it. */
function hasMarkInComment({ taken }: Leaf): boolean {
  return [...taken].some((node) => node.type === 'text' && node.value.includes(CODE_MARK))
}

/**
 * `lossy` with the other cells of the rows where one of them has a backtick: a span can join a cell with one that has no
 * report. The table repair escapes the other rows.
 */
function withRows(leaves: ReadonlyMap<string, Leaf>, lossy: ReadonlySet<Leaf>): Set<Leaf> {
  const rows = new Set([...lossy].flatMap((leaf) => leaf.row === undefined || !holdsMark(leaf) ? [] : [leaf.row]))
  const cells = rows.size === 0 ? [] : [...leaves.values()].filter(({ row }) => row !== undefined && rows.has(row))
  return new Set([...lossy, ...cells])
}

/** How many of `keys` are among `back`. */
function countHeld(keys: readonly string[], back: readonly string[]): number {
  const left = new Map<string, number>()
  for (const key of back) left.set(key, (left.get(key) ?? 0) + 1)
  return keys.filter((key) => {
    const count = left.get(key) ?? 0
    if (count > 0) left.set(key, count - 1)
    return count > 0
  }).length
}

/**
 * How many of the nodes in the leaves of a tree its source, `back`, holds, each without its content and its attributes.
 * The share of the nodes of the leaves that it holds unchanged decides between equal ones.
 */
function heldNodes(leaves: ReadonlyMap<string, Leaf>, back: DocumentNode): number {
  const own = [...leaves.values()]
  const read = [...leavesOf(back, true).values()]
  const forms = (each: readonly Leaf[]): string[] => each.flatMap(({ nodes }) => nodes.map(formKey))
  const whole = (each: readonly Leaf[]): string[] =>
    each.flatMap(({ children, taken }) => children.filter((node) => !taken.has(node)).map(treeKey))
  const wanted = whole(own)
  return countHeld(forms(own), forms(read)) + countHeld(wanted, whole(read)) / (wanted.length + 1)
}

/** The spans `read` of `source` that the leaf `held` of the tree does not hold and no report of it names. */
function strays(held: Pick<Leaf, 'spans' | 'lost' | 'kept'>, read: readonly Span[], source: ByteCursor): number {
  if (read.length === 0) return 0
  const left = new Map<string, number>()
  const keyOf = ({ type, value }: Span): string => `${type} ${value}`
  for (const span of held.spans) left.set(keyOf(span), (left.get(keyOf(span)) ?? 0) + 1)
  const others = read.filter((span) => {
    const count = left.get(keyOf(span)) ?? 0
    left.set(keyOf(span), count - 1)
    return count <= 0
  })
  if (others.length === 0 || held.lost.length === 0) return others.length
  const written = others.flatMap(({ pos }) => pos === undefined ? [] :
    [unescaped(source.src.slice(source.stringOffset(pos.startOffset), source.stringOffset(pos.endOffset)))])
  // No spelling of a span here holds a line feed, so it stands in one of the texts.
  const lost = substringsIn(held.lost.join('\n'), new Set(written))
  const kept = substringsIn(held.kept, lost)
  return others.length - written.filter((spelling) => lost.has(spelling) && !kept.has(spelling)).length
}

interface Strays {
  count: number
  /** The leaves with one, with their count where the leaves read are those of the tree. */
  leaves: ReadonlyMap<Leaf, number | undefined>
}

const readOf = ({ output: { source }, read }: LossyWrite): DocumentNode => read ?? buildSource(source, true).document

/** The spans that the output reads as, in `back`, and the tree does not hold. */
function straysOf(leaves: ReadonlyMap<string, Leaf>, { output: { source, diagnostics } }: LossyWrite, back: DocumentNode): Strays {
  const held = [...leaves.values()]
  const read = [...leavesOf(back, true).values()]
  const cursor = new ByteCursor(source)
  if (held.length !== read.length) {
    // A loss can split a leaf or join two; then the leaves with a loss stand for those with a stray span.
    const whole = {
      spans: held.flatMap(({ spans }) => spans), lost: held.flatMap(({ lost }) => lost), kept: held.map(({ kept }) => kept).join('\n'),
    }
    const lossy = leavesAt(leaves, new Set(diagnostics.flatMap(({ path }) => path === undefined ? [] : [path])))
    const count = strays(whole, read.flatMap(({ spans }) => spans), cursor)
    return { count, leaves: new Map([...lossy].map((leaf) => [leaf, undefined])) }
  }
  let count = 0
  const strayed = new Map<Leaf, number>()
  for (const [at, leaf] of held.entries()) {
    const found = strays(leaf, read[at]?.spans ?? [], cursor)
    count += found
    if (found > 0) strayed.set(leaf, found)
  }
  return { count, leaves: strayed }
}

/**
 * Adds each text that `diagnostics` report to its leaf. A text that lost a line feed keeps its escapes. Where the comment
 * in front leaves the table, each text gets a report of its own, which can be for its missing escape.
 */
function addLostTexts(document: DocumentNode, leaves: ReadonlyMap<string, Leaf>, diagnostics: readonly Diagnostic[]): void {
  const reported = new Set<Node | null>()
  const lossy = new Set<Leaf>()
  for (const { path } of diagnostics) {
    const leaf = path?.endsWith('/value') ? leafAt(leaves, path) : undefined
    if (path === undefined || leaf === undefined || leaf.isSplit) continue
    const node = nodeAt(document, path.slice(0, -'/value'.length))
    if (node?.type !== 'text' || node.value.includes('\n')) continue
    reported.add(node)
    lossy.add(leaf)
    leaf.lost.push(unescaped(node.value))
  }
  for (const leaf of lossy) {
    leaf.kept = leaf.texts.filter((text) => !reported.has(text)).map(({ value }) => unescaped(value)).join('')
  }
}

/**
 * The reports of nodes and of fields other than a value, which an escape must not add to, but for those of the nodes
 * `taken`, which a comment takes anyway.
 */
function otherLosses(document: DocumentNode, { output: { diagnostics } }: LossyWrite, taken: ReadonlySet<Node>): number {
  return diagnostics.filter(({ code, path }) => {
    const node = taken.size === 0 || path === undefined ? null : nodeAt(document, path)
    return (node === null || !taken.has(node)) && (code === 'structure-unspellable' || !path?.endsWith('/value'))
  }).length
}

/** The first private-use character from `code` on that `source` does not hold. */
export function unusedCharacter(source: string, code: number): string {
  const used = new Set(source.match(/[\u{e000}-\u{10ffff}]/gu))
  let at = code
  while (used.has(String.fromCodePoint(at))) at++
  return String.fromCodePoint(at)
}

/**
 * Puts the characters `slash` and `tick` for every backtick of the texts of `leaf`, and `slash` twice for a backslash in
 * front of one, which is written as two. With `apart`, those in an attribute block stay as they are.
 */
function mark({ texts, joined }: Leaf, slash: string, tick: string, apart: boolean): void {
  const blocks = apart ? blockTicksOf(texts, joined) : undefined
  let beforeTick = false
  for (const text of [...texts].reverse()) {
    const { value } = text
    let end = value.length
    const bare = blocks?.get(text)
    while (value[end - 1] === ESCAPE_MARK) end--
    text.value = value.slice(0, end).replace(/\\*`|\\+/gu, (run, at: number) =>
      run.endsWith(CODE_MARK) && bare?.has(at + run.length - 1) !== true ? slash.repeat(2 * run.length - 1) + tick : run) +
      (beforeTick ? slash.repeat(2 * (value.length - end)) : value.slice(end))
    beforeTick = joined.has(text) && (end === 0 ? beforeTick : /^\\*`/u.test(value))
  }
}

interface EscapedWrite<Written> {
  readonly second: Written
  /** The reports of the cells that the escapes join, where `back` is the read of the write. */
  readonly joinedIn: (back: DocumentNode) => Diagnostic[]
  /** The leaves of the write with the stand-ins, as its source reads. */
  readonly stood: () => Map<string, Leaf>
  /** A key of one of them as that of the leaf with its backticks. */
  readonly decode: (key: string) => string
}

/**
 * The write of `document` with every backtick of the texts in the leaves `chosen` escaped. Two characters that are no
 * markup stand for each of them in the write, so the escapes of the other characters are those of the text without a span.
 * With `apart`, the backticks in an attribute block take no escape: where such a block has no host, a backslash in it is text.
 */
function writeEscaped<Written extends LossyWrite>(document: DocumentNode, first: Written, chosen: ReadonlySet<string>,
  apart: boolean, write: (tree: DocumentNode) => Written): EscapedWrite<Written> {
  const copy = copySlotTree(document)
  const marked = [...leavesOf(copy)].flatMap(([path, leaf]) => chosen.has(path) ? [leaf] : [])
  const held = first.output.source + marked.flatMap(({ texts }) => texts.map(({ value }) => value)).join('')
  const tick = unusedCharacter(held, FIRST_PRIVATE)
  const slash = unusedCharacter(held + tick, FIRST_PRIVATE)
  for (const leaf of marked) mark(leaf, slash, tick, apart)
  const written = write(copy)
  const source = written.output.source.replaceAll(slash, ESCAPE_MARK).replaceAll(tick, CODE_MARK)
  const clean = (text: string): string => text.replaceAll(slash, '').replaceAll(tick, CODE_MARK).replaceAll(ESCAPE_MARK + ESCAPE_MARK, '')
  const known = new Set(written.output.diagnostics.map(({ path }) => path))
  const joinedIn = (back: DocumentNode): Diagnostic[] => joinedCellLosses(document, () => readOf(written), back, known, clean)
  // A key is JSON, which holds a backslash as two.
  const decode = (key: string): string =>
    key.replaceAll(slash + slash, ESCAPE_MARK + ESCAPE_MARK).replaceAll(slash, '').replaceAll(tick, CODE_MARK)
  const second = { ...written, output: { ...written.output, source }, read: undefined }
  return { second, joinedIn, stood: () => leavesOf(readOf(written), true), decode }
}

/** The tables of `document` whose rows, or the cells of one, have another count in `back`; all of them where no row can be paired. */
function splitTables(document: DocumentNode, back: DocumentNode): Set<string> {
  const rows = rowsOf(back)
  const own = rowsOf(document)
  const isPaired = own.length === rows.length
  return new Set(own.flatMap(({ row, tablePath }, at) =>
    isPaired && row.children.length === rows[at]?.row.children.length ? [] : [tablePath]))
}

/** The paths of `reports` and all those above them. */
function pathsAbove(reports: readonly Diagnostic[]): Set<string> {
  return new Set(reports.flatMap(({ path = '' }) => path.split('/').map((_, at, steps) => steps.slice(0, at + 1).join('/'))))
}

/** A report for each of the tables `split` that has one among `before`, at the table or in it, and none among `now`. */
function lostTables(document: DocumentNode, split: ReadonlySet<string>, before: readonly Diagnostic[],
  now: readonly Diagnostic[]): Diagnostic[] {
  if (split.size === 0) return []
  const known = pathsAbove(before)
  const named = pathsAbove(now)
  return [...split].flatMap((path) => {
    const table = known.has(path) && !named.has(path) ? nodeAt(document, path) : null
    return table === null ? [] : [lossAt(table, null, path)]
  })
}

/**
 * The write, which reads as `back`, with the reports `joined` and those of its lost column spans added, and without those
 * of column spans that stand in it. The write itself held no backtick, so where they take a row or split one, a
 * table that only the write `first` reports is reported too.
 */
function withReports<Written extends LossyWrite>(document: DocumentNode, written: Written, back: DocumentNode,
  joinedCells: readonly Diagnostic[], first: Written): Written {
  const diagnostics = withoutStandingSpans(document, back, written.output.diagnostics)
  const lost = lostTables(document, splitTables(document, back), first.output.diagnostics, [...diagnostics, ...joinedCells])
  const joined = [...joinedCells, ...lost]
  const spans = unnamedSpanLosses(document, back, new Set([...diagnostics, ...joined].map(({ path }) => path)))
  if (joined.length + spans.length === 0 && diagnostics === written.output.diagnostics) return written
  const known = new Set(diagnostics.map(({ path }) => path))
  const added = new Map([...joined, ...spans].filter(({ path }) => !known.has(path)).map((loss) => [loss.path, loss])).values()
  return { ...written, output: { ...written.output, diagnostics: inDocumentOrder(document, [...diagnostics, ...added]) } }
}

/** A write with escapes, the stray spans that it leaves and how many nodes of the tree its source holds. */
type Attempt<Written> = readonly [written: Written, left: Strays, held: number]

type Gains = (back: DocumentNode) => boolean

/** The path of a field that `treesEqual` compares and an escape can change. It leaves out others, as the target of a reference. */
const COMPARED_FIELD = /\/(?:value|columns|colspan|rowspan|span)$/u

/** `written`, which reads as its tree: a report of the write with the stand-ins is not one of its source. */
function withoutLosses<Written extends LossyWrite>(written: Written): Written {
  const diagnostics = written.output.diagnostics.filter(({ code, path = '' }) =>
    code !== 'structure-unspellable' && !(code === 'field-unspellable' && COMPARED_FIELD.test(path)))
  return { ...written, output: { ...written.output, diagnostics } }
}

/** `second` where it is an attempt that has fewer reports than `first` and no more stray spans or fewer nodes. */
function betterOf<Written extends LossyWrite>(first: Attempt<Written> | undefined,
  second: Attempt<Written> | undefined): Attempt<Written> | undefined {
  if (first === undefined || second === undefined) return second ?? first
  const isBetter = second[0].output.diagnostics.length < first[0].output.diagnostics.length && second[1].count <= first[1].count &&
    second[2] >= first[2]
  return isBetter ? second : first
}

/**
 * The write of `document`. Where it reads as a span the tree does not hold, the leaves with one are written with every
 * backtick of their texts escaped, if that gives the tree, or fewer such spans and no fewer of the nodes. Of two that hold
 * as many nodes, the one with fewer reports stands. With `whole`, no table repair follows, so the other cells of a row
 * count too.
 */
function writtenAgain<Written extends LossyWrite>(document: DocumentNode, whole: boolean,
  write: (tree: DocumentNode) => Written): Written {
  const first = write(document)
  if (first.output.diagnostics.length === 0 || !first.output.source.includes(CODE_MARK)) return first
  const leaves = leavesOf(document)
  addLostTexts(document, leaves, first.output.diagnostics)
  // Only a leaf with a backtick in a text can be written again.
  if (![...leaves.values()].some(holdsMark)) return first
  const read = readOf(first)
  const strayed = straysOf(leaves, first, read)
  const held = heldNodes(leaves, read)
  const taken = new Set([...leaves.values()].flatMap((leaf) => [...leaf.taken]))
  const othersOf = (written: Written): number => otherLosses(document, written, taken)
  const escaped = (wanted: (leaf: Leaf) => boolean, gains?: Gains): Attempt<Written> | undefined => {
    const holdsBlockTick = (path: string): boolean => {
      const leaf = leaves.get(path)
      return leaf !== undefined && blockTicksOf(leaf.texts, leaf.joined).size > 0
    }
    const chosen = [...leaves].flatMap(([path, leaf]) => wanted(leaf) && holdsMark(leaf) ? [path] : [])
    if (chosen.length === 0) return undefined
    const bulk = escapedWith(chosen, false, gains)
    const isWhole = bulk?.[0].output.diagnostics.length === 0
    if (isWhole || !chosen.some(holdsBlockTick)) return bulk
    return betterOf(bulk, escapedWith(chosen, true, gains))
  }
  const escapedWith = (chosen: readonly string[], apart: boolean, gains?: Gains): Attempt<Written> | undefined => {
    const { second, joinedIn, stood, decode } = writeEscaped(document, first, new Set(chosen), apart, write)
    const back = readOf(second)
    const kept = heldNodes(leaves, back)
    if (gains?.(back) === false || kept < held || (kept === held && othersOf(second) > othersOf(first))) return undefined
    const left = straysOf(leaves, second, back)
    const isBetter = left.count < strayed.count || (gains !== undefined && left.count === strayed.count && kept > held)
    if (treesEqual(document, back)) return [withoutLosses(second), left, kept]
    if (!isBetter) return undefined
    const joined = joinedIn(back)
    const reported = withReports(document, second, back, joined, first)
    const { diagnostics } = reported.output
    const changed = changedLeafLosses(document, leaves, new Set(chosen), stood(), leavesOf(back, true), decode, pathsAbove(joined),
      pathsAbove(diagnostics.filter(({ code, path }) => code !== 'field-unspellable' || path?.endsWith('/value'))), diagnostics)
    if (changed.length === 0) return [reported, left, kept]
    const output = { ...reported.output, diagnostics: inDocumentOrder(document, [...diagnostics, ...changed]) }
    return [{ ...reported, output }, left, kept]
  }
  // Where the source splits or joins leaves, the ones with a report stand for those with a stray span.
  // The other cells of their rows are escaped too where the source then holds more.
  const escapedRows = (atLeast: number): Attempt<Written> | undefined => {
    const lossy = new Set([...strayed.leaves].flatMap(([leaf, count]) => count === undefined ? [leaf] : []))
    const cells = withRows(leaves, lossy)
    const wide = cells.size > lossy.size ? escaped((leaf) => cells.has(leaf)) : undefined
    return wide !== undefined && wide[2] > atLeast ? wide : undefined
  }
  // A comment can take a span with the cells it joins, which leaves no span to count.
  const besideComments = (): Written => {
    const isTaken = (leaf: Leaf): boolean => strayed.leaves.has(leaf) && hasMarkInComment(leaf)
    const rows = rowsOf(document)
    const before = rowsOf(read)
    const gained = new Set<TableRowNode | undefined>()
    // An escape can also join the cells of its row, so only the rows that gain a cell keep theirs.
    const gains = (back: DocumentNode): boolean => {
      const after = rowsOf(back)
      if (after.length !== before.length) return false
      const change = after.map(({ row }, at) => row.children.length - (before[at]?.row.children.length ?? 0))
      if (after.length === rows.length) for (const [at, cells] of change.entries()) if (cells > 0) gained.add(rows[at]?.row)
      return change.every((cells) => cells >= 0)
    }
    return (escaped(isTaken, gains) ?? escaped((leaf) => gained.has(leaf.row) && isTaken(leaf), gains))?.[0] ?? first
  }
  const near = escaped((leaf) => strayed.leaves.has(leaf))
  const second = !whole || near?.[1].count === 0 ? near : escapedRows(near?.[2] ?? held) ?? near
  if (second === undefined) return besideComments()
  // A leaf that keeps its stray spans keeps its spelling too.
  const isImproved = (leaf: Leaf): boolean => (second[1].leaves.get(leaf) ?? 0) < (strayed.leaves.get(leaf) ?? 0)
  const isCounted = [...strayed.leaves.values(), ...second[1].leaves.values()].every((count) => count !== undefined)
  if (!isCounted || [...strayed.leaves.keys()].every(isImproved)) return second[0]
  return escaped(isImproved)?.[0] ?? second[0]
}

/** The write of `document` without stray code spans, and with the reports of table cells settled by its source. */
export function withoutStrayCode<Written extends LossyWrite>(document: DocumentNode, whole: boolean,
  write: (tree: DocumentNode) => Written): Written {
  const written = writtenAgain(document, whole, write)
  // The reports of a part that is written on its own are left to its caller.
  if (!whole) return written
  const { diagnostics } = written.output
  const left = withSettledCells(document, () => readOf(written), diagnostics)
  return left === diagnostics ? written : { ...written, output: { ...written.output, diagnostics: left } }
}
