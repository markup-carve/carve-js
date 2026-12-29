// C2-W-117: the comparison with the parse can stop at a name that did not form, so the losses behind it have no report. Each
// mention, tag and core extension is looked up in the parse of the source by its place between the letters of the document.
import { alignRuns } from './align-runs.ts'
import { type DocumentNode, forEachSlot, type Node, SOURCE_ORDER } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { shownOf } from './write-live-constructs.ts'

/** A named node: its key, its path, and the number of letters in front of it. */
interface Named {
  readonly key: string
  readonly path: string
  readonly start: number
  readonly node: Node
}

type Sign = Extract<Node, { type: 'smart_punctuation' }>

/** What a tree shows, in source order. */
interface NamesOf {
  readonly letters: string
  readonly named: readonly Named[]
  readonly signs: readonly { readonly kind: Sign['kind'], readonly path: string }[]
}

function keyOf(node: Node): string | undefined {
  if (node.type === 'mention') return `@${node.target}`
  if (node.type === 'tag') return `#${node.name}`
  // A dotted name gives way to its fallback, which another report names.
  return node.type === 'inline_extension' && !node.name.includes('.') ? `:${node.name}` : undefined
}

/** What stands for text: the letters, the digits, and the signs that a lost name reads back with. */
const NO_LETTERS = /[^\p{L}\p{N}@#]+/gu

/** What stands for the text of `node`. A lost name reads back as text that spells it. */
function lettersOf(node: Node): string {
  return (keyOf(node) ?? (node.type === 'abbreviation' ? node.key : shownOf(node))).replaceAll(NO_LETTERS, '')
}

function namesOf(root: DocumentNode): NamesOf {
  const parts: string[] = []
  let length = 0
  const named: Named[] = []
  const signs: { kind: Sign['kind'], path: string }[] = []
  const pending: [node: Node, path: string][] = [[root, '']]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, path] = entry
    const key = keyOf(node)
    if (key !== undefined) named.push({ key, path, start: length, node })
    if (node.type === 'smart_punctuation') signs.push({ kind: node.kind, path })
    const letters = lettersOf(node)
    if (letters !== '') parts.push(letters)
    length += letters.length
    const below: [Node, string][] = []
    forEachSlot(node, (nodes, step, single) => {
      if (writesSlotOf(node, step)) nodes.forEach((child, at) => below.push([child, single ? `${path}/${step}` : `${path}/${step}/${at}`]))
    }, SOURCE_ORDER, root.extensions)
    for (let child = below.pop(); child !== undefined; child = below.pop()) pending.push(child)
  }
  return { letters: parts.join(''), named, signs }
}

/** The letters of a tree with a mark below zero in front of those of each name, one for each key. */
function codesOf({ letters, named }: NamesOf, marks: Map<string, number>): number[] {
  const codes: number[] = []
  let at = 0
  const addUpTo = (end: number): void => { while (at < end) codes.push(letters.charCodeAt(at++)) }
  for (const { key, start } of named) {
    addUpTo(start)
    const mark = marks.get(key) ?? -1 - marks.size
    marks.set(key, mark)
    codes.push(mark)
  }
  addUpTo(letters.length)
  return codes
}

/** The names of `own` whose letters stand in `read`, which has other letters, without a name around them. */
function unalignedNames(own: NamesOf, read: NamesOf): Named[] {
  const marks = new Map<string, number>()
  const codes = codesOf(own, marks)
  const targets = alignRuns(codes, codesOf(read, marks))
  if (targets === null) return []
  const isHeld = (at: number): boolean => at >= codes.length || (targets[at] ?? -1) >= 0
  // The letters of a name stand behind its mark and those of the names in front of it.
  return own.named.filter(({ start }, at) => !isHeld(start + at) && isHeld(start + at + 1))
}

const countOf = (counts: ReadonlyMap<string, number>, key: string): number => counts.get(key) ?? 0

function countKeys(named: readonly Named[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { key } of named) counts.set(key, countOf(counts, key) + 1)
  return counts
}

/** The nodes of `own` whose letters stand in the parse without the node. */
function lostNames(own: NamesOf, read: NamesOf): Named[] {
  if (own.letters === read.letters) {
    const held = new Set(read.named.map(({ key, start }) => `${start} ${key}`))
    return own.named.filter(({ key, start }) => !held.has(`${start} ${key}`))
  }
  // Where the letters differ, the alignment can miss a place, so a name that the parse gives as often is held.
  const [wanted, found] = [countKeys(own.named), countKeys(read.named)]
  const isShort = ({ key }: Named): boolean => countOf(wanted, key) > countOf(found, key)
  return own.named.some(isShort) ? unalignedNames(own, read).filter(isShort) : []
}

/** The nodes that stand at more than one place. The write reports the loss of such a node once. */
function sharedNodes(named: readonly Named[]): Set<Node> {
  const seen = new Set<Node>()
  return new Set(named.flatMap(({ node }) => seen.size === seen.add(node).size ? [node] : []))
}

/** The smart punctuation of `own` that the parse gives as another kind, where it gives as much of it. */
function changedSigns(own: NamesOf, read: NamesOf): string[] {
  if (own.signs.length !== read.signs.length) return []
  return own.signs.flatMap(({ kind, path }, at) => kind === read.signs[at]?.kind ? [] : [path])
}

/** The names and the kinds of smart punctuation of `document` that `readBack` lacks and `diagnostics` do not name, by path. */
export function unreportedNames(document: DocumentNode, diagnostics: readonly Diagnostic[],
  readBack: () => DocumentNode): Map<string, string | null> {
  const losses = new Map<string, string | null>()
  const reported = new Set(diagnostics.map(({ path }) => path))
  // The loss of the document stands for all of it.
  if (reported.has('')) return losses
  const own = namesOf(document)
  if (own.named.length === 0) return losses
  const read = namesOf(readBack())
  const fields = new Set(diagnostics.map(({ path = '' }) => path.slice(0, path.lastIndexOf('/'))))
  const isReported = (path: string): boolean => reported.has(path) || fields.has(path)
  const shared = sharedNodes(own.named)
  for (const { path, node } of lostNames(own, read)) if (!isReported(path) && !shared.has(node)) losses.set(path, null)
  for (const path of changedSigns(own, read)) if (!isReported(path)) losses.set(path, 'kind')
  return losses
}
