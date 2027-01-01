// C2-W-117: beside another loss the writer can leave a link as text without a report. The nodes that point at something are
// compared with those of the parse of the source, and each lost one that no report covers gets its own.
import { type DocumentNode, forEachSlot, isBreak, isQualifiedExtension, type Node, nodeAt, SOURCE_ORDER } from './ast.ts'
import { pushAll } from './arrays.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { buildSource } from './ast-blocks.ts'
import { holdsBlankLine } from './write-check-placed.ts'
import { combineStats } from './write-code-line-feed.ts'
import { withJoinedCode, writesSlotOf } from './write-code-runs.ts'
import { withEscapedCitations } from './write-cited-links.ts'
import type { FullerSource } from './write-live-text.ts'
import { NO_COPIES, type Origins, originsOf, targetsOf } from './write-copied-ranges.ts'
import { CODE_LIKE } from './write-tables.ts'
import { CONTEXT, INLINE_TYPES, lettersOf, pointerKey, shownOf } from './write-live-constructs.ts'
import { lossOf } from './write-state.ts'
import { copyOccurrences } from './write-writable.ts'
import type { WriteOptions, WriteOutput, WriterStats } from './write.ts'

/** The fields whose loss takes the target of a node. */
const TARGETS: ReadonlySet<string> = new Set(['href', 'src', 'key'])

/** A node that points at something, or defines what others point at. */
interface Pointer {
  path: string
  /** The node, or that of the tree which it is known to come from. */
  node: Node
  /** The node itself, and whether it is a reference with a text and a key of its own. */
  own: Node
  isFull: boolean
  /** Whether some source can hold its target. */
  isSpellable: boolean
  /** Whether it is an image whose alt text ends the block, so the report of a lost node around it stands for both (C2-W-124). */
  endsBlock: boolean
  /** What it shows, or undefined where an extension writes its own source for a part of it. */
  text: string | undefined
  /** The number of letters in front of the node, and up to its end. */
  start: number
  end: number
}

interface Pointers {
  /** The letters that the tree shows, or none without paths. */
  letters: string
  byKey: Map<string, Pointer[]>
  /** The sources of the citations. */
  cited: ReadonlySet<string>
}

/** Whether `node` spells a target that no source holds. */
function hasNoSpelling(node: Node): boolean {
  if ((node.type !== 'link' && node.type !== 'image') || node.key !== undefined) return false
  return /[ \t\r\n]/u.test((node.type === 'link' ? node.href : node.src) ?? '')
}

function isFullReference(node: Node): boolean {
  return (node.type === 'link' || node.type === 'image') && node.refForm === 'full'
}

function endsBlock(node: Node): boolean {
  return node.type === 'image' && /\n[ \t\r]*\n/u.test(node.alt ?? '')
}

function addPointer(byKey: Map<string, Pointer[]>, key: string, pointer: Pointer): void {
  const pointers = byKey.get(key)
  if (pointers === undefined) byKey.set(key, [pointer])
  else pointers.push(pointer)
}

/** What the pointers of a tree show, in one string, so that the text of a nested one is a part of it. */
class Shown {
  /** The number of extensions that write their own source. */
  sources = 0
  /** Whether the text ends in a space. */
  private isApart = true
  private text = ''

  get length(): number {
    return this.text.length
  }

  add(node: Node): void {
    const own = isBreak(node) ? ' ' : shownOf(node)
    if (own === '') return
    const folded = own.replaceAll(/[ \t\r\n]+/gu, ' ')
    this.text += this.isApart && folded.startsWith(' ') ? folded.slice(1) : folded
    this.isApart = folded.endsWith(' ')
  }

  /** The text from `start` to `end`, without a space at its ends. */
  part(start: number, end: number): string {
    const from = this.text[start] === ' ' ? start + 1 : start
    return this.text.slice(from, end > from && this.text[end - 1] === ' ' ? end - 1 : end)
  }
}

/**
 * The pointers of `root` that are not copied. Without `isPlaced` they have no paths, and what stands beside them is
 * not read.
 */
function pointersOf(root: DocumentNode, isPlaced: boolean, origins = NO_COPIES): Pointers {
  const byKey = new Map<string, Pointer[]>()
  const cited = new Set<string>()
  const steps: (string | number)[] = ['']
  const shown = new Shown()
  const ranges: [pointer: Pointer, start: number, end: number][] = []
  let letters = ''
  let depth = 0
  const visitSlots = (node: Node): void => {
    forEachSlot(node, (nodes, step, single) => {
      if (nodes.length === 0 || !writesSlotOf(node, step)) return
      steps.push(step)
      nodes.forEach((child, at) => {
        if (!single) steps.push(at)
        visit(child)
        if (!single) steps.pop()
      })
      steps.pop()
    }, SOURCE_ORDER, root.extensions)
  }
  const visit = (node: Node): void => {
    const key = pointerKey(node)
    if (key !== undefined) depth++
    const [start, from, sources] = [letters.length, shown.length, shown.sources]
    if (isPlaced) letters += lettersOf(shownOf(node))
    if (depth > 0) shown.add(node)
    if (isQualifiedExtension(node) && node.source !== undefined) shown.sources++
    if (node.type === 'citation_group') cited.add(node.raw)
    if (node.type !== 'text') visitSlots(node)
    if (key === undefined) return
    depth--
    if (origins.isCopied(node)) return
    const pointer: Pointer = { path: isPlaced ? steps.join('/') : '', node: origins.ownerOf(node) ?? node,
      own: node, isFull: isFullReference(node),
      isSpellable: !hasNoSpelling(node), text: undefined, endsBlock: endsBlock(node), start, end: letters.length }
    addPointer(byKey, key, pointer)
    if (shown.sources === sources) ranges.push([pointer, from, shown.length])
  }
  visit(root)
  for (const [pointer, start, end] of ranges) pointer.text = shown.part(start, end)
  return { letters, byKey, cited }
}

/** Whether a report is at the node of a pointer or its target, or stands for it at a node above. */
function isCovered({ path, endsBlock }: Pointer, { reported, lost, around }: Covered): boolean {
  if (around.has(path) || reported.has(path) || [...TARGETS].some((field) => reported.has(`${path}/${field}`))) return true
  if (!endsBlock) return false
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) if (lost.has(path.slice(0, end))) return true
  return false
}

type Side = 'before' | 'behind'

function lettersAt(letters: string, { start, end }: Pointer, side: Side): string {
  return side === 'before' ? letters.slice(Math.max(0, start - CONTEXT), start) : letters.slice(end, end + CONTEXT)
}

/** The letters beside a node that tell which node of a source is that of a tree, the surest first. */
const BESIDE: readonly (readonly Side[])[] = [['before', 'behind'], ['before'], ['behind'], []]

interface Matched {
  /** The nodes without one of the source, and those whose text is another one there. */
  lost: readonly Pointer[]
  changed: readonly Pointer[]
  /** The nodes of the source that are none of the tree. */
  rest: readonly Pointer[]
}

/** Matches each of `found`, in `source`, with one of `wanted`, in `tree`. */
function matched(wanted: readonly Pointer[], tree: string, found: readonly Pointer[], source: string): Matched {
  let left = wanted
  let rest = found
  const pair = (sides: readonly Side[], hasText: boolean): void => {
    const contextOf = (letters: string, pointer: Pointer): string =>
      [...sides.map((side) => lettersAt(letters, pointer, side)), hasText ? pointer.text ?? '' : ''].join('|')
    const counts = new Map<string, number>()
    for (const pointer of rest) counts.set(contextOf(source, pointer), (counts.get(contextOf(source, pointer)) ?? 0) + 1)
    const taken = new Map<string, number>()
    left = left.filter((pointer) => {
      const context = contextOf(tree, pointer)
      const count = taken.get(context) ?? 0
      if (count >= (counts.get(context) ?? 0)) return true
      taken.set(context, count + 1)
      return false
    })
    rest = rest.filter((pointer) => {
      const context = contextOf(source, pointer)
      const count = taken.get(context) ?? 0
      taken.set(context, count - 1)
      return count <= 0
    })
  }
  for (const sides of BESIDE) pair(sides, true)
  const unlike = left.filter(({ text }) => text !== undefined)
  for (const sides of BESIDE) pair(sides, false)
  const lost = new Set(left)
  return { lost: left, changed: unlike.filter((pointer) => !lost.has(pointer)), rest }
}

/**
 * Matches each of `found` with the one of `wanted` whose target it has, where that is known and the node stands once. The
 * others stay for `matched`.
 */
function placedOf(wanted: readonly Pointer[], found: readonly Pointer[]): Matched {
  const nodes = new Set<Node>()
  const shared = new Set<Node>()
  for (const { node } of wanted) (nodes.has(node) ? shared : nodes).add(node)
  const back = new Map(found.filter(({ node }) => nodes.has(node) && !shared.has(node)).map((pointer) => [pointer.node, pointer]))
  if (back.size === 0) return { lost: wanted, changed: [], rest: found }
  const placed = new Set(back.values())
  return {
    lost: wanted.filter(({ node }) => !back.has(node)),
    changed: wanted.filter(({ node, text }) => text !== undefined && back.has(node) && back.get(node)?.text !== text),
    rest: found.filter((pointer) => !placed.has(pointer)),
  }
}

interface Written {
  output: WriteOutput
  stats: WriterStats
  /** The parse of the source, where a step before has it. */
  read?: DocumentNode
  fuller?: FullerSource
}

interface Covered {
  reported: ReadonlySet<string>
  /** The nodes that are lost as a whole. */
  lost: ReadonlySet<string>
  /** The nodes above a report, and those of them above that of a verbatim value. */
  above: ReadonlySet<string>
  around: ReadonlySet<string>
}

function addAbove(path: string, above: Set<string>): void {
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (above.size === above.add(path.slice(0, end)).size) return
  }
}

/**
 * The paths that a report covers. A blank line in a verbatim value ends the block, so the nodes around it are lost with it
 * (C2-W-124).
 */
function coveredPaths(document: DocumentNode, diagnostics: readonly Diagnostic[]): Covered {
  const reported = new Set<string>()
  const lost = new Set<string>()
  const above = new Set<string>()
  const around = new Set<string>()
  for (const { code, path } of diagnostics) {
    // An image without a known alt text is written, so that report covers no loss of it.
    if (path === undefined || code === 'image-alt-unknown') continue
    reported.add(path)
    addAbove(path, above)
    const node = code === 'structure-unspellable' ? nodeAt(document, path) : null
    if (node !== null) lost.add(path)
    if (node !== null && CODE_LIKE.has(node.type) && holdsBlankLine(node)) addAbove(path, around)
  }
  return { reported, lost, above, around }
}

/** What the source of a write lacks of the nodes that point at something. */
interface LostLinks {
  /** How many are lost, or have another text, that some source can hold. */
  count: number
  /** The paths of those that no report covers. */
  silent: ReadonlySet<string>
  /** The paths of those that `count` counts. */
  paths: ReadonlySet<string>
  origins: Origins
}

/** The keys of `wanted` whose nodes are not the same ones in `found`. */
function changedKeys(wanted: Pointers, found: Pointers): string[] {
  return [...wanted.byKey].flatMap(([key, pointers]) => {
    const back = found.byKey.get(key) ?? []
    const isSame = pointers.length === back.length && pointers.every((pointer, at) => {
      const other = back[at]
      return other !== undefined && (pointer.text === undefined || pointer.text === other.text)
    })
    return isSame ? [] : [key]
  })
}

function fullOnes(pointers: readonly Pointer[] = []): Pointer[] {
  return pointers.filter(({ isFull }) => isFull)
}

/** The keys for which `found` has fewer full references than `wanted`. */
function shortKeys(wanted: Pointers, found: Pointers): string[] {
  return [...wanted.byKey].flatMap(([key, pointers]) =>
    fullOnes(pointers).length > fullOnes(found.byKey.get(key)).length ? [key] : [])
}

/** The pointers of a tree whose nodes stand once, and the path in it of the one whose target each one of a source has. */
interface Owners {
  wanted: Pointers
  paths: ReadonlyMap<Pointer, string>
}

/** The owners of the nodes with one of `keys`. */
function ownersOf(keys: readonly string[], document: DocumentNode, source: string, found: Pointers): Owners | undefined {
  if (keys.length === 0) return undefined
  const owners = new Map<Pointer, string>()
  // A node that stands twice has no target of its own.
  const copy = copyOccurrences(document)
  const wanted = pointersOf(copy, true)
  const paths = new Map(keys.flatMap((key) => (wanted.byKey.get(key) ?? []).map(({ node, path }) => [node, path])))
  const origins = targetsOf(copy, source)
  // A step back in the source costs time, so the nodes come in its order and not key by key.
  const inOrder = keys.flatMap((key) => found.byKey.get(key) ?? [])
    .sort((a, b) => (a.own.pos?.startOffset ?? 0) - (b.own.pos?.startOffset ?? 0))
  for (const pointer of inOrder) {
    const owner = origins.ownerOf(pointer.own)
    const path = owner && paths.get(owner)
    if (path !== undefined) owners.set(pointer, path)
  }
  return { wanted, paths: owners }
}

/**
 * Whether `found` shows the first word of `reported`. The target of a reference that the source drops with its table cell can be
 * found in a later one, which does not.
 */
function showsStartOf(reported: Pointer | undefined, found: Pointer): boolean {
  const word = /[\p{L}\p{N}]+/u.exec(reported?.text ?? '')?.[0]
  return word !== undefined && found.text?.includes(word) === true
}

/** `found`, each node with a target with the node of the one of `wanted` whose target it has. The `open` ones have no report yet. */
function ownedOnes(found: readonly Pointer[], wanted: readonly Pointer[], open: readonly Pointer[],
  owners: Owners | undefined): readonly Pointer[] {
  if (owners === undefined) return found
  const openNodes = new Set(open.map(({ node }) => node))
  const openTexts = new Set(open.map(({ text }) => text))
  const byPath = new Map(wanted.map((pointer) => [pointer.path, pointer]))
  return found.map((pointer) => {
    const owner = byPath.get(owners.paths.get(pointer) ?? '')
    if (owner === undefined) return pointer
    const isShown = showsStartOf(owner, pointer)
    // An empty text tells nothing: an image in it can read back as text.
    if (!isShown && owner.text !== '' && owner.text !== pointer.text && openTexts.has(pointer.text)) return pointer
    return isShown || openNodes.has(owner.node) ? { ...pointer, node: owner.node } : pointer
  })
}

/**
 * Adds to `silent` the full references with one of `keys` that the source has no full reference for and no report covers. The
 * writer never spells one in a shorter form, so a shortcut reference to the same key is the label of a lost one.
 */
function addLostFullOnes(keys: readonly string[], owners: Owners | undefined, found: Pointers, coverage: Covered,
  silent: Set<string>): void {
  if (owners === undefined) return
  const { wanted } = owners
  for (const key of keys) {
    const fulls = fullOnes(wanted.byKey.get(key))
    // A node with a report is the lost one, so the others come first.
    const open = fulls.filter((pointer) => !silent.has(pointer.path) && !isCovered(pointer, coverage))
    const openNodes = new Set(open.map(({ node }) => node))
    const { lost, rest } = placedOf(fulls, ownedOnes(fullOnes(found.byKey.get(key)), fulls, open, owners))
    const left = lost.filter(({ node }) => openNodes.has(node))
    for (const { path } of matched(left, wanted.letters, rest, found.letters).lost) silent.add(path)
  }
}

/** The links, images, references and definitions of `document` that the source of a write lacks or gives another text. */
function lostLinks(document: DocumentNode, { output: { source, diagnostics }, read }: Written): LostLinks {
  const silent = new Set<string>()
  const paths = new Set<string>()
  const own = pointersOf(document, false)
  if (own.byKey.size === 0) return { count: 0, silent, paths, origins: NO_COPIES }
  const back = read ?? buildSource(source, true).document
  const origins = originsOf(document, own.cited, source)
  const kept = pointersOf(back, false, origins)
  const keys = changedKeys(own, kept)
  const short = shortKeys(own, kept)
  if (keys.length + short.length === 0) return { count: 0, silent, paths, origins }
  const wanted = pointersOf(document, true)
  const found = pointersOf(back, true, origins)
  const coverage = coveredPaths(document, diagnostics)
  const above = new Set(coverage.above)
  const owners = ownersOf([...new Set([...keys, ...short])], document, source, found)
  const unlike: Pointer[] = []
  for (const key of keys) {
    const pointers = wanted.byKey.get(key) ?? []
    const covered = new Set(pointers.filter((pointer) => isCovered(pointer, coverage)))
    // A node with a report is the lost one, so the others come first.
    const uncovered = pointers.filter((pointer) => !covered.has(pointer))
    const placed = placedOf(pointers, ownedOnes(found.byKey.get(key) ?? [], pointers, uncovered, owners))
    const open = matched(placed.lost.filter((pointer) => !covered.has(pointer)), wanted.letters, placed.rest, found.letters)
    const others = matched(placed.lost.filter((pointer) => covered.has(pointer)), wanted.letters, open.rest, found.letters)
    for (const { path, isSpellable } of [placed.changed, open.lost, open.changed, others.lost, others.changed].flat()) {
      if (isSpellable) paths.add(path)
    }
    for (const { path } of [...open.lost, ...others.lost]) addAbove(path, above)
    for (const { path } of open.lost) silent.add(path)
    pushAll(unlike, [...placed.changed.filter((pointer) => !covered.has(pointer)), ...open.changed])
  }
  // A node with another text because a node in it is lost is no loss of its own.
  for (const { path } of unlike) if (!above.has(path)) silent.add(path)
  addLostFullOnes(short, owners, found, coverage, silent)
  return { count: paths.size, silent, paths, origins }
}

/** Whether `entry` is about a field of one of the nodes at `paths`. All of these have their nodes in `children`. */
function isFieldOf({ code, path = '' }: Diagnostic, paths: ReadonlySet<string>): boolean {
  if (code !== 'field-unspellable') return false
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (path.startsWith('/children/', end)) return false
    if (paths.has(path.slice(0, end))) return true
  }
  return false
}

/** `written` with a report for each node of `document` at the paths `silent`. */
function withReports(document: DocumentNode, written: Written, silent: ReadonlySet<string>): Written {
  if (silent.size === 0) return written
  const { output } = written
  const added: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const place = placeOf(frame, ordinal)
    if (!silent.has(place.pointer)) return
    const entry = lossOf(frame.node, null)
    placeAt(entry, frame.node, place, '')
    added.push(entry)
  })
  // C2-W-117: a node that is lost as a whole has no report for its fields.
  const kept = output.diagnostics.filter((entry) => !isFieldOf(entry, silent))
  return { ...written, output: { ...output, diagnostics: inDocumentOrder(document, [...kept, ...added]) } }
}

type Write = (document: DocumentNode, options: WriteOptions | undefined) => Written

/** A write of a tree, and what it lost. */
interface Attempt {
  written: Written
  lost: LostLinks
}

/** The write that is `kept`, with the work of the `other` one. */
function withStats(kept: Written, other: Written): Written {
  return { ...kept, stats: combineStats([other.stats, kept.stats]) }
}

/** A round writes the whole tree at most twice, so the cost stays linear. */
const ROUNDS = 8

/** The types that a lost link changes by itself, and those that only show text. */
const UNCOUNTED: ReadonlySet<string> = new Set(['text', 'link', 'image', 'mention', 'smart_punctuation'])

/** How many nodes of each type `root` holds that are not copied. */
function typeCounts(root: DocumentNode, origins = NO_COPIES): Map<string, number> {
  const counts = new Map<string, number>()
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!UNCOUNTED.has(node.type) && !origins.isCopied(node)) counts.set(node.type, (counts.get(node.type) ?? 0) + 1)
    const parent = node
    forEachSlot(node, (nodes, step) => { if (writesSlotOf(parent, step)) pushAll(pending, nodes) }, SOURCE_ORDER, root.extensions)
  }
  return counts
}

/** Finds the citations of a tree whose copied brackets take in a link beside them, and writes them with a backslash in front. */
class FreedLinks {
  private readonly document: DocumentNode
  private readonly write: (document: DocumentNode) => Written
  private wanted: ReadonlyMap<string, number> | undefined
  private best: Attempt

  constructor(document: DocumentNode, best: Attempt, write: (document: DocumentNode) => Written) {
    this.document = document
    this.best = best
    this.write = write
  }

  /** How many nodes of each type of the tree the source of `written` holds. */
  private kept({ written: { output, read }, lost }: Attempt): Map<string, number> {
    const found = typeCounts(read ?? buildSource(output.source, true).document, lost.origins)
    this.wanted ??= typeCounts(this.document)
    return new Map([...this.wanted].map(([type, count]) => [type, Math.min(count, found.get(type) ?? 0)]))
  }

  /** Writes the tree with the links at `paths` freed, and keeps that write where no other node pays for it. */
  private take(paths: ReadonlySet<string>, limit: number): boolean {
    const escaped = withEscapedCitations(this.document, paths)
    if (escaped === undefined) return false
    const written = this.write(escaped)
    const { written: before } = this.best
    const lost = lostLinks(escaped, written)
    const kept = this.kept({ written, lost })
    const isBetter = lost.count <= limit && [...this.kept(this.best)].every(([type, count]) => count <= (kept.get(type) ?? 0))
    this.best = isBetter ? { written: withStats(written, before), lost } : { ...this.best, written: withStats(before, written) }
    return isBetter
  }

  /** The best write. Where some citations cannot take the backslash, the others are found by halves. */
  find(): Attempt {
    const parts = [[...this.best.lost.paths]]
    let freed: string[] = []
    for (let round = 0; round < ROUNDS; round++) {
      const part = parts.shift()
      if (part === undefined) break
      const paths = [...freed, ...part]
      if (this.take(new Set(paths), this.best.lost.count - 1)) {
        freed = paths.filter((path) => !this.best.lost.paths.has(path))
        // A backslash that freed no link goes again.
        if (freed.length < paths.length) this.take(new Set(freed), this.best.lost.count)
      } else if (part.length > 1) parts.push(part.slice(0, part.length >> 1), part.slice(part.length >> 1))
    }
    return this.best
  }
}

/** `best`, or its write with the fuller source that the escapes of its texts left aside, where that one keeps more links. */
function withFullerSource(document: DocumentNode, best: Attempt): Attempt {
  const { written, lost } = best
  const { fuller, output } = written
  if (fuller === undefined || fuller.of !== output.source || lost.count === 0) return best
  const other = { ...written, output: { ...output, source: fuller.source }, read: fuller.read }
  const left = lostLinks(document, other)
  if (left.count >= lost.count || [...left.paths].some((path) => !lost.paths.has(path))) return best
  const isBack = (path: string): boolean => lost.paths.has(path) && !left.paths.has(path)
  const found = pointersOf(fuller.read, false)
  const isFull = (node: Node | null): boolean => node !== null && isFullReference(node) &&
    (found.byKey.get(pointerKey(node) ?? '') ?? []).every((pointer) => pointer.isFull)
  other.output.diagnostics = output.diagnostics.filter(({ code, path = '' }) => {
    if (code === 'structure-unspellable') return !isBack(path)
    const place = path.slice(0, path.lastIndexOf('/'))
    return !(path.endsWith('/refForm') && isBack(place) && isFull(nodeAt(document, place)))
  })
  return { written: other, lost: left }
}

/**
 * `written`, or the write with joined code spans or escaped citations where that one keeps more links, with a report for
 * each link, image, reference and definition of `document` that is lost.
 */
export function withKeptLinks(document: DocumentNode, options: WriteOptions | undefined, written: Written, write: Write): Written {
  let best: Attempt = { written, lost: lostLinks(document, written) }
  if (best.lost.count === 0) return withReports(document, written, best.lost.silent)
  let writeBest = write
  const joined = withJoinedCode(document, options, write)
  if (joined !== undefined) {
    const lost = lostLinks(document, joined)
    if (lost.count < best.lost.count) {
      best = { written: withStats(joined, written), lost }
      writeBest = (tree, settings) => withJoinedCode(tree, settings, write) ?? write(tree, settings)
    } else best = { written: withStats(written, joined), lost: best.lost }
  }
  best = new FreedLinks(document, best, (tree) => writeBest(tree, options)).find()
  best = withFullerSource(document, best)
  return withReports(document, best.written, best.lost.silent)
}

/**
 * C2-W-112: `written` without the reports of a code span and of a block that the write with joined code spans does not give,
 * where both have the same source. That one compares the joined span with that of the source, and not the first of its parts.
 */
export function withJoinedReports(document: DocumentNode, options: WriteOptions | undefined, written: Written, write: Write): Written {
  const { diagnostics, source } = written.output
  const nodeOf = ({ path }: Diagnostic): Node | null => path === undefined ? null : nodeAt(document, path)
  if (!diagnostics.some((entry) => nodeOf(entry)?.type === 'code')) return written
  const joined = withJoinedCode(document, options, write)
  if (joined === undefined) return written
  const named = new Set(joined.output.diagnostics.map(({ path }) => path))
  const isKept = (entry: Diagnostic): boolean => {
    const node = named.has(entry.path) ? null : nodeOf(entry)
    return node === null || (INLINE_TYPES.has(node.type) && !(node.type === 'code' && joined.first.has(entry.path ?? '')))
  }
  const kept = joined.output.source === source ? diagnostics.filter(isKept) : diagnostics
  return { ...withStats(written, joined), output: { ...written.output, diagnostics: kept } }
}
