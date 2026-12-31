// C2-W-088: an attribute block without a host is text as it stands, so a backslash that write-stray-code.ts puts at a
// backtick in it is content.
import { type DocumentNode, forEachSlot, type Node, type TextNode } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { attributeBlocksEnd } from './lines.ts'
import { isCovered, lossAt } from './write-joined-cells.ts'
import { CODE_MARK, ESCAPE_MARK } from './write-tables.ts'

/** The places of backticks in the joined texts of each leaf, by the path of the leaf. */
type TickPlaces = ReadonlyMap<string, ReadonlySet<number>>

type Texts = ReadonlyMap<string, { readonly texts: readonly TextNode[], readonly children: readonly Node[] }>

const joined = (texts: readonly TextNode[]): string => texts.map(({ value }) => value).join('')

/** The places in `text` of the backticks in an attribute block. */
export function blockTicks(text: string): Set<number> {
  const places = new Set<number>()
  for (const { 0: block, index } of text.matchAll(/\{[^{}]*\}/gu)) {
    if (!block.includes(CODE_MARK) || attributeBlocksEnd(block, 0, block.length) !== block.length) continue
    for (const { index: at } of block.matchAll(/`/gu)) places.add(index + at)
  }
  return places
}

/** The places in `own` of the backticks that have more backslashes in front of them in `read`, where nothing else differs. */
function addedAt(own: string, read: string): Set<number> {
  const places = new Set<number>()
  let at = 0
  for (let place = 0; place < own.length; place++) {
    const from = at
    while (own[place] === CODE_MARK && read[at] === ESCAPE_MARK) at++
    if (own[place] !== read[at]) return new Set()
    if (at > from) places.add(place)
    at++
  }
  return at === read.length ? places : new Set()
}

/** The backticks of the leaves `chosen` whose backslash the leaves `back` of the source hold as text. */
export function literalTicks(leaves: Texts, chosen: readonly string[], back: Texts): TickPlaces {
  const found = new Map<string, ReadonlySet<number>>()
  for (const path of chosen) {
    const own = joined(leaves.get(path)?.texts ?? [])
    const read = joined(back.get(path)?.texts ?? [])
    const places = own.length < read.length ? addedAt(own, read) : new Set<number>()
    if (places.size > 0) found.set(path, places)
  }
  return found
}

/** The reports of the texts that hold one of the backticks `places`, but for those in a node that `reports` name. */
export function literalTickLosses(document: DocumentNode, leaves: Texts, places: TickPlaces, reports: readonly Diagnostic[]): Diagnostic[] {
  const known = new Set(reports.map(({ path }) => path))
  return [...places].flatMap(([list, ticks]) => {
    const { texts, children } = leaves.get(list) ?? { texts: [], children: [] }
    const changed = new Set<Node>()
    let place = 0
    for (const text of texts) for (const _ of text.value.split('')) if (ticks.has(place++)) changed.add(text)
    const losses: Diagnostic[] = []
    const visit = (nodes: readonly Node[], path: string, single: boolean): void => nodes.forEach((node, at) => {
      const place = single ? path : `${path}/${at}`
      if (changed.has(node) && !isCovered(`${place}/value`, known)) losses.push(lossAt(node, 'value', place))
      forEachSlot(node, (slot, step, only) => { visit(slot, `${place}/${step}`, only) }, undefined, document.extensions)
    })
    visit(children, list, false)
    return losses
  })
}
