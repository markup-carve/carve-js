// C2-W-088: a loss ends the escape rounds of a block, and the backticks of its texts keep the escapes of the last round.
// Two of them can form a span. Such a block is written again with a backslash at every backtick of its texts.
import { buildSource } from './ast-blocks.ts'
import { treeKey } from './ast-json.ts'
import { type DocumentNode, forEachSlot, isInlineParent, type Node, nodeAt, type TableRowNode, type TextNode } from './ast.ts'
import { pushAll } from './arrays.ts'
import { type Diagnostic, inDocumentOrder } from './diagnostics.ts'
import { formKey } from './write-form-tables.ts'
import { joinedCellLosses } from './write-joined-cells.ts'
import { CODE_LIKE, CODE_MARK, ESCAPE_MARK } from './write-tables.ts'
import { unescaped } from './write-live-text.ts'
import { ByteCursor } from './positions.ts'
import { copySlotTree } from './write-slot-copy.ts'

const FIRST_PRIVATE = 0xe100

interface LossyWrite {
  output: { source: string, diagnostics: readonly Diagnostic[] }
}

type Span = Extract<Node, { type: 'code' | 'raw_inline' | 'literal_inline' | 'math' }>

/** The inline content of a block, or its title. */
interface Leaf {
  children: readonly Node[]
  /** All nodes in it. */
  nodes: Node[]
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

/** The leaves of `document` by the path of their list, in document order. */
function leavesOf(document: DocumentNode): Map<string, Leaf> {
  const leaves = new Map<string, Leaf>()
  function visitInline(node: Node, leaf: Leaf, keyed: boolean, before?: Node): void {
    leaf.nodes.push(node)
    if (node.type === 'text') {
      if (!keyed) leaf.texts.push(node)
      if (before?.type === 'text') leaf.joined.add(node)
    } else if (isSpan(node)) leaf.spans.push(node)
    const isKeyed = keyed || ('refForm' in node && (node.refForm === 'collapsed' || node.refForm === 'shortcut'))
    forEachSlot(node, (children) => {
      for (const [at, child] of children.entries()) visitInline(child, leaf, isKeyed, children[at - 1])
    })
  }
  function visitBlock(node: Node, path: string, above?: TableRowNode, isBelow = false): void {
    const row = node.type === 'table_row' ? node : above
    const isSplit = isBelow || (node.type === 'table' && node.children[0]?.type === 'comment')
    forEachSlot(node, (children, step, single) => {
      if (step.startsWith('metadata')) return
      const list = `${path}/${step}`
      if (isInlineParent(node) || step === 'title') {
        const leaf: Leaf = { children, nodes: [], row, isSplit, texts: [], joined: new Set(), spans: [], lost: [], kept: '' }
        leaves.set(list, leaf)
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

/** The leaf that holds the node or field at `path`, or the leaves below it. */
function leavesAt(leaves: ReadonlyMap<string, Leaf>, path: string): Leaf[] {
  const leaf = leafAt(leaves, path)
  return leaf !== undefined ? [leaf] : [...leaves].flatMap(([list, below]) => list.startsWith(`${path}/`) ? [below] : [])
}

const holdsMark = ({ texts }: Leaf): boolean => texts.some(({ value }) => value.includes(CODE_MARK))

/** The table rows in `node`, in document order. */
function rowsOf(node: Node): TableRowNode[] {
  const rows: TableRowNode[] = node.type === 'table_row' ? [node] : []
  if (!isInlineParent(node)) forEachSlot(node, (children) => { for (const child of children) pushAll(rows, rowsOf(child)) })
  return rows
}

/** Whether a backtick of a text stands behind a line comment, which takes it. */
function hasMarkInComment({ nodes }: Leaf): boolean {
  const at = nodes.findIndex((node) => node.type === 'comment' && node.form === 'line')
  return at >= 0 && nodes.slice(at).some((node) => node.type === 'text' && node.value.includes(CODE_MARK))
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
  const read = [...leavesOf(back).values()]
  const forms = (each: readonly Leaf[]): string[] => each.flatMap(({ nodes }) => nodes.map(formKey))
  const whole = (each: readonly Leaf[]): string[] => each.flatMap(({ children }) => children.map(treeKey))
  const wanted = whole(own)
  return countHeld(forms(own), forms(read)) + countHeld(wanted, whole(read)) / (wanted.length + 1)
}

/** The spans `read` of `source` that the leaf `held` of the tree does not hold and no report of it names. */
function strays(held: Pick<Leaf, 'spans' | 'lost' | 'kept'>, read: readonly Span[], source: ByteCursor): number {
  if (read.length === 0) return 0
  const left = new Map<string, number>()
  const keyOf = ({ type, value }: Span): string => `${type} ${value}`
  for (const span of held.spans) left.set(keyOf(span), (left.get(keyOf(span)) ?? 0) + 1)
  return read.filter((span) => {
    const count = left.get(keyOf(span)) ?? 0
    left.set(keyOf(span), count - 1)
    if (count > 0) return false
    const { pos } = span
    if (pos === undefined || held.lost.length === 0) return true
    const written = unescaped(source.src.slice(source.stringOffset(pos.startOffset), source.stringOffset(pos.endOffset)))
    return held.kept.includes(written) || !held.lost.some((text) => text.includes(written))
  }).length
}

interface Strays {
  count: number
  /** The leaves with one, with their count where the leaves read are those of the tree. */
  leaves: ReadonlyMap<Leaf, number | undefined>
}

const readOf = ({ output: { source } }: LossyWrite): DocumentNode => buildSource(source, true).document

/** The spans that the output reads as, in `back`, and the tree does not hold. */
function straysOf(leaves: ReadonlyMap<string, Leaf>, { output: { source, diagnostics } }: LossyWrite, back: DocumentNode): Strays {
  const held = [...leaves.values()]
  const read = [...leavesOf(back).values()]
  const cursor = new ByteCursor(source)
  if (held.length !== read.length) {
    // A loss can split a leaf or join two; then the leaves with a loss stand for those with a stray span.
    const whole = {
      spans: held.flatMap(({ spans }) => spans), lost: held.flatMap(({ lost }) => lost), kept: held.map(({ kept }) => kept).join('\n'),
    }
    const lossy = diagnostics.flatMap(({ path }) => path === undefined ? [] : leavesAt(leaves, path))
    const count = strays(whole, read.flatMap(({ spans }) => spans), cursor)
    return { count, leaves: new Map(lossy.map((leaf) => [leaf, undefined])) }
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

/** The reports of nodes and of fields other than a value, which an escape must not add to. */
function otherLosses({ output: { diagnostics } }: LossyWrite): number {
  return diagnostics.filter(({ code, path }) => code === 'structure-unspellable' || !path?.endsWith('/value')).length
}

/** The first private-use character from `code` on that `source` does not hold. */
function unusedCharacter(source: string, code: number): string {
  let at = code
  while (source.includes(String.fromCodePoint(at))) at++
  return String.fromCodePoint(at)
}

/**
 * Puts the characters `slash` and `tick` for every backtick of the texts of `leaf`, and `slash` twice for a backslash in
 * front of one, which is written as two.
 */
function mark({ texts, joined }: Leaf, slash: string, tick: string): void {
  let beforeTick = false
  for (const text of [...texts].reverse()) {
    const { value } = text
    let end = value.length
    while (value[end - 1] === ESCAPE_MARK) end--
    text.value = value.slice(0, end).replace(/\\*`|\\+/gu, (run) =>
      run.endsWith(CODE_MARK) ? slash.repeat(2 * run.length - 1) + tick : run) +
      (beforeTick ? slash.repeat(2 * (value.length - end)) : value.slice(end))
    beforeTick = joined.has(text) && (end === 0 ? beforeTick : /^\\*`/u.test(value))
  }
}

interface EscapedWrite<Written> {
  readonly second: Written
  /** The reports of the cells that the escapes join, where `back` is the read of the write. */
  readonly joinedIn: (back: DocumentNode) => Diagnostic[]
}

/**
 * The write of `document` with every backtick of the texts in the leaves `chosen` escaped. Two characters that are no
 * markup stand for each of them in the write, so the escapes of the other characters are those of the text without a span.
 */
function writeEscaped<Written extends LossyWrite>(document: DocumentNode, first: Written, chosen: ReadonlySet<string>,
  write: (tree: DocumentNode) => Written): EscapedWrite<Written> {
  const copy = copySlotTree(document)
  const marked = [...leavesOf(copy)].flatMap(([path, leaf]) => chosen.has(path) ? [leaf] : [])
  const held = first.output.source + marked.flatMap(({ texts }) => texts.map(({ value }) => value)).join('')
  const tick = unusedCharacter(held, FIRST_PRIVATE)
  const slash = unusedCharacter(held + tick, FIRST_PRIVATE)
  for (const leaf of marked) mark(leaf, slash, tick)
  const written = write(copy)
  const source = written.output.source.replaceAll(slash, ESCAPE_MARK).replaceAll(tick, CODE_MARK)
  const clean = (text: string): string => text.replaceAll(slash, '').replaceAll(tick, CODE_MARK).replaceAll(ESCAPE_MARK + ESCAPE_MARK, '')
  const known = new Set(written.output.diagnostics.map(({ path }) => path))
  const joinedIn = (back: DocumentNode): Diagnostic[] => joinedCellLosses(document, () => readOf(written), back, known, clean)
  return { second: { ...written, output: { ...written.output, source } }, joinedIn }
}

/** The write with the reports `joined` added. */
function withReports<Written extends LossyWrite>(document: DocumentNode, written: Written, joined: readonly Diagnostic[]): Written {
  if (joined.length === 0) return written
  const { diagnostics } = written.output
  const known = new Set(diagnostics.map(({ path }) => path))
  const added = joined.filter(({ path }) => !known.has(path))
  return { ...written, output: { ...written.output, diagnostics: inDocumentOrder(document, [...diagnostics, ...added]) } }
}

/** A write with escapes, the stray spans that it leaves and how many nodes of the tree its source holds. */
type Attempt<Written> = readonly [written: Written, left: Strays, held: number]

/**
 * The write of `document`. Where it reads as a span the tree does not hold, the leaves with one are written with every
 * backtick of their texts escaped, if that gives fewer such spans and no fewer of the nodes. Of two that hold as many
 * nodes, the one with fewer reports stands. With `whole`, no table repair follows, so the other cells of a row count too.
 */
export function withoutStrayCode<Written extends LossyWrite>(document: DocumentNode, whole: boolean,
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
  const escaped = (wanted: (leaf: Leaf) => boolean, gains?: (back: DocumentNode) => boolean): Attempt<Written> | undefined => {
    const chosen = [...leaves].filter(([, leaf]) => wanted(leaf) && holdsMark(leaf))
    if (chosen.length === 0) return undefined
    const { second, joinedIn } = writeEscaped(document, first, new Set(chosen.map(([path]) => path)), write)
    const back = readOf(second)
    const kept = heldNodes(leaves, back)
    if (gains?.(back) === false || kept < held || (kept === held && otherLosses(second) > otherLosses(first))) return undefined
    const left = straysOf(leaves, second, back)
    const isBetter = left.count < strayed.count || (gains !== undefined && left.count === strayed.count && kept > held)
    return isBetter ? [withReports(document, second, joinedIn(back)), left, kept] : undefined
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
      const change = after.map((row, at) => row.children.length - (before[at]?.children.length ?? 0))
      if (after.length === rows.length) for (const [at, cells] of change.entries()) if (cells > 0) gained.add(rows[at])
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
