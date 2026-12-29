// C2-W-117: the comparison with the parse can stop at a name that did not form, so the losses behind it have no report. Each
// mention, tag and core extension is looked up in the parse of the source by its place between the letters of the document.
import { alignRuns } from './align-runs.ts'
import { type DocumentNode, forEachSlot, type Node, SOURCE_ORDER } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { writesSlotOf } from './write-code-runs.ts'
import { lettersOf, shownOf } from './write-live-constructs.ts'

/** A named node: its key, its path, and the number of letters in front of it. */
interface Named {
  readonly key: string
  readonly path: string
  readonly start: number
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

/** What `node` shows by itself. The name of a core extension counts, since a lost one reads back as text that spells it. */
function spelledOf(node: Node): string {
  if (node.type === 'abbreviation') return node.key
  return node.type === 'inline_extension' && !node.name.includes('.') ? node.name : shownOf(node)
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
    if (key !== undefined) named.push({ key, path, start: length })
    if (node.type === 'smart_punctuation') signs.push({ kind: node.kind, path })
    const letters = lettersOf(spelledOf(node))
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

/** Gives the place in `read` of each place in `own`, or -1 where the letter behind it is gone. Null where they are too far apart. */
function placesIn(own: string, read: string): ((at: number) => number) | null {
  if (own === read) return (at) => at
  const codesOf = (letters: string): number[] => Array.from(letters, (_, at) => letters.charCodeAt(at))
  const targets = alignRuns(codesOf(own), codesOf(read))
  return targets === null ? null : (at) => at === own.length ? read.length : targets[at] ?? -1
}

const countOf = (counts: ReadonlyMap<string, number>, key: string): number => counts.get(key) ?? 0

function countKeys(named: readonly Named[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { key } of named) counts.set(key, countOf(counts, key) + 1)
  return counts
}

/** The nodes of `own` whose letters stand in the parse without the node. */
function lostNames(own: NamesOf, read: NamesOf): Named[] {
  const [wanted, found] = [countKeys(own.named), countKeys(read.named)]
  // Where the letters differ, the alignment can miss a place, so a name that the parse gives as often is held.
  const short = own.letters === read.letters ? own.named
    : own.named.filter(({ key }) => countOf(wanted, key) > countOf(found, key))
  const placeOf = short.length === 0 ? null : placesIn(own.letters, read.letters)
  if (placeOf === null) return []
  const held = new Set(read.named.map(({ key, start }) => `${start} ${key}`))
  return short.filter(({ key, start }) => {
    const place = placeOf(start)
    return place >= 0 && !held.has(`${place} ${key}`)
  })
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
  for (const { path } of lostNames(own, read)) if (!isReported(path)) losses.set(path, null)
  for (const path of changedSigns(own, read)) if (!isReported(path)) losses.set(path, 'kind')
  return losses
}
