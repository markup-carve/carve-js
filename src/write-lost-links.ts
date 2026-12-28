// C2-W-117: beside another loss the writer can leave a link as text without a report. The nodes that point at something are
// compared with those of the parse of the source, and each lost one that no report covers gets its own.
import { type DocumentNode, forEachSlot, isBreak, isQualifiedExtension, type Node, nodeAt, SOURCE_ORDER } from './ast.ts'
import { foldLabel } from './ast-attributes.ts'
import { pushAll } from './arrays.ts'
import { type Diagnostic, inDocumentOrder, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { buildSource } from './ast-blocks.ts'
import { holdsBlankLine } from './write-check-placed.ts'
import { combineStats } from './write-code-line-feed.ts'
import { withJoinedCode, writesSlotOf } from './write-code-runs.ts'
import { CODE_LIKE } from './write-tables.ts'
import { CONTEXT, lettersOf, shownOf } from './write-live-constructs.ts'
import { lossOf } from './write-state.ts'
import type { WriteOptions, WriteOutput, WriterStats } from './write.ts'

/** The fields whose loss takes the target of a node. */
const TARGETS: ReadonlySet<string> = new Set(['href', 'src', 'key'])

/** A node that points at something, or defines what others point at. */
interface Pointer {
  path: string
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
}

/** Whether `node` spells a target that no source holds. */
function hasNoSpelling(node: Node): boolean {
  if ((node.type !== 'link' && node.type !== 'image') || node.key !== undefined) return false
  return /[ \t\r\n]/u.test((node.type === 'link' ? node.href : node.src) ?? '')
}

/** What `node` points at, by its type. */
function keyOf(node: Node): string | undefined {
  if (node.type === 'autolink') return `autolink ${node.href}`
  if (node.type === 'footnote_ref' || node.type === 'link_reference_definition') return `${node.type} ${foldLabel(node.key)}`
  if (node.type !== 'link' && node.type !== 'image') return undefined
  if (node.key !== undefined) return `${node.type} to ${foldLabel(node.key)}`
  return `${node.type} ${(node.type === 'link' ? node.href : node.src) ?? ''}`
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

/** The pointers of `root`. Without `isPlaced` they have no paths, and what stands beside them is not read. */
function pointersOf(root: DocumentNode, isPlaced: boolean): Pointers {
  const byKey = new Map<string, Pointer[]>()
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
    const key = keyOf(node)
    if (key !== undefined) depth++
    const [start, from, sources] = [letters.length, shown.length, shown.sources]
    if (isPlaced) letters += lettersOf(shownOf(node))
    if (depth > 0) shown.add(node)
    if (isQualifiedExtension(node) && node.source !== undefined) shown.sources++
    if (node.type !== 'text') visitSlots(node)
    if (key === undefined) return
    depth--
    const pointers = byKey.get(key) ?? []
    if (pointers.length === 0) byKey.set(key, pointers)
    const pointer: Pointer = { path: isPlaced ? steps.join('/') : '', isSpellable: !hasNoSpelling(node), text: undefined,
      endsBlock: node.type === 'image' && /\n[ \t\r]*\n/u.test(node.alt ?? ''), start, end: letters.length }
    pointers.push(pointer)
    if (shown.sources === sources) ranges.push([pointer, from, shown.length])
  }
  visit(root)
  for (const [pointer, start, end] of ranges) pointer.text = shown.part(start, end)
  return { letters, byKey }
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

interface Written {
  output: WriteOutput
  stats: WriterStats
  /** The parse of the source, where a step before has it. */
  read?: DocumentNode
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

/** The links, images, references and definitions of `document` that the source of a write lacks or gives another text. */
function lostLinks(document: DocumentNode, { output: { source, diagnostics }, read }: Written): LostLinks {
  const silent = new Set<string>()
  let count = 0
  const own = pointersOf(document, false)
  if (own.byKey.size === 0) return { count, silent }
  const back = read ?? buildSource(source, true).document
  const keys = changedKeys(own, pointersOf(back, false))
  if (keys.length === 0) return { count, silent }
  const wanted = pointersOf(document, true)
  const found = pointersOf(back, true)
  const coverage = coveredPaths(document, diagnostics)
  const above = new Set(coverage.above)
  const unlike: Pointer[] = []
  for (const key of keys) {
    const pointers = wanted.byKey.get(key) ?? []
    const covered = new Set(pointers.filter((pointer) => isCovered(pointer, coverage)))
    // A node with a report is the lost one, so the others come first.
    const open = matched(pointers.filter((pointer) => !covered.has(pointer)), wanted.letters, found.byKey.get(key) ?? [], found.letters)
    const others = matched([...covered], wanted.letters, open.rest, found.letters)
    count += [...open.lost, ...open.changed, ...others.lost, ...others.changed].filter(({ isSpellable }) => isSpellable).length
    for (const { path } of [...open.lost, ...others.lost]) addAbove(path, above)
    for (const { path } of open.lost) silent.add(path)
    pushAll(unlike, open.changed)
  }
  // A node with another text because a node in it is lost is no loss of its own.
  for (const { path } of unlike) if (!above.has(path)) silent.add(path)
  return { count, silent }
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

/**
 * `written`, or the write with joined code spans where that one keeps more links, with a report for each link, image,
 * reference and definition of `document` that is lost.
 */
export function withKeptLinks(document: DocumentNode, options: WriteOptions | undefined, written: Written,
  write: (document: DocumentNode, options: WriteOptions | undefined) => Written): Written {
  const lost = lostLinks(document, written)
  const joined = lost.count === 0 ? undefined : withJoinedCode(document, options, write)
  if (joined === undefined) return withReports(document, written, lost.silent)
  const lostJoined = lostLinks(document, joined)
  return lostJoined.count < lost.count
    ? { ...withReports(document, joined, lostJoined.silent), stats: combineStats([written.stats, joined.stats]) }
    : { ...withReports(document, written, lost.silent), stats: combineStats([joined.stats, written.stats]) }
}
