// C2-W-117: what the writer could not write, by node.
import type { Node } from './ast.ts'

type Places = readonly (string | null)[]

const NO_PLACES: Places = []

/** The nodes with a loss, in the order of the first one, each with its places: null for the node itself, or a field. */
export class LostNodes implements Iterable<Node> {
  /** The losses below these ones, which stay as they are while these are in use: a probe is made too often to copy them. */
  private readonly base: LostNodes | null
  /** The nodes that `base` does not have, or has with other places. One without places has no loss any more. */
  private readonly places = new Map<Node, Places>()
  private count: number

  constructor(from?: LostNodes) {
    this.base = from === undefined || from.places.size > 0 ? from ?? null : from.base
    this.count = from?.size ?? 0
  }

  get size(): number {
    return this.count
  }

  has(node: Node): boolean {
    return this.placesOf(node).length > 0
  }

  /** Whether the loss of `place` in `node` is recorded. */
  holds(node: Node, place: string | null): boolean {
    return this.placesOf(node).includes(place)
  }

  /** The fields of `node` whose loss is recorded. */
  fieldsOf(node: Node): string[] {
    return this.placesOf(node).filter((place) => place !== null)
  }

  add(node: Node, place: string | null): void {
    const places = this.placesOf(node)
    if (places.length === 0) this.count++
    this.places.set(node, [...places, place])
  }

  /** Takes back the loss of `place`, which is recorded once at most. */
  drop(node: Node, place: string | null): void {
    const places = this.placesOf(node)
    const kept = places.filter((each) => each !== place)
    if (kept.length === 0 && places.length > 0) this.count--
    if (kept.length > 0 || this.base?.has(node) === true) this.places.set(node, kept)
    else this.places.delete(node)
  }

  * [Symbol.iterator](): Iterator<Node> {
    for (const node of this.base ?? []) if (this.has(node)) yield node
    for (const node of this.places.keys()) if (this.has(node) && this.base?.has(node) !== true) yield node
  }

  private placesOf(node: Node): Places {
    return this.places.get(node) ?? this.base?.placesOf(node) ?? NO_PLACES
  }
}
