// carve#7184: the escapes a chain of single-escape rounds asks for next, where its last steps repeat with a fixed shift.
import { forEachSlot, type Node, SOURCE_ORDER, type TextNode } from './ast.ts'
import type { Writer } from './write-state.ts'

type Escape = [TextNode, number]

const MAX_PERIOD = 4

/** The text nodes of a group in source order, with the index of each. */
export interface TextOrder {
  head: Node | undefined
  length: number
  texts: TextNode[]
  index: Map<TextNode, number>
}

export function textOrder(order: TextOrder | null, group: readonly Node[]): TextOrder {
  if (order !== null && order.head === group[0] && order.length === group.length) return order
  const texts: TextNode[] = []
  const collect = (nodes: readonly Node[]): void => {
    for (const child of nodes) {
      if (child.type === 'text') texts.push(child)
      forEachSlot(child, collect, SOURCE_ORDER)
    }
  }
  collect(group)
  return { head: group[0], length: group.length, texts, index: new Map(texts.map((text, at) => [text, at])) }
}

/**
 * Where the last steps of `trail` repeat with a period of up to four, each step `period` steps after another shifted by
 * the same number of later text nodes and characters over two whole periods, the escapes that continue that shift, in order,
 * up to the first that is not the same unescaped character as the step it continues. Else null.
 */
export function progression(w: Writer, order: TextOrder, trail: readonly Escape[]): Escape[] | null {
  const places: [number, number][] = []
  for (const [node, at] of trail) {
    const index = order.index.get(node)
    if (index === undefined) return null
    places.push([index, at])
  }
  for (let period = 1; period <= MAX_PERIOD && 3 * period <= places.length; period++) {
    const shift = shiftOver(places, period)
    if (shift !== null) return continued(w, order, places, period, shift)
  }
  return null
}

function shiftOver(places: readonly [number, number][], period: number): [number, number] | null {
  const last = places.length - 1
  const texts = places[last]![0] - places[last - period]![0]
  const chars = places[last]![1] - places[last - period]![1]
  // Within one text node the rounds do not keep a fixed step: a run of brackets skips one near its end.
  if (texts <= 0) return null
  for (let k = places.length - 2 * period; k < last; k++) {
    if (places[k]![0] - places[k - period]![0] !== texts || places[k]![1] - places[k - period]![1] !== chars) return null
  }
  return [texts, chars]
}

function continued(w: Writer, order: TextOrder, places: [number, number][], period: number,
  shift: [number, number]): Escape[] | null {
  const next: Escape[] = []
  const taken = new Set(places.map(([index, at]) => `${index}.${at}`))
  for (;;) {
    const [index, at] = places[places.length - period]!
    const node = order.texts[index + shift[0]]
    const offset = at + shift[1]
    if (node === undefined || offset < 0 || offset >= node.value.length ||
      node.value[offset] !== order.texts[index]!.value[at] || w.escapes.get(node)?.includes(offset) === true ||
      taken.has(`${index + shift[0]}.${offset}`)) break
    taken.add(`${index + shift[0]}.${offset}`)
    places.push([index + shift[0], offset])
    next.push([node, offset])
  }
  return next.length > 0 ? next : null
}
