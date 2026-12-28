// C2-W-117: what the writer could not write, by node.
import type { Node } from './ast.ts'

/** The nodes with a loss, in the order of the first one, each with its places: null for the node itself, or a field. */
export class LostNodes implements Iterable<Node> {
  private readonly places: Map<Node, readonly (string | null)[]>

  constructor(from?: LostNodes) {
    this.places = new Map(from?.places)
  }

  get size(): number {
    return this.places.size
  }

  has(node: Node): boolean {
    return this.places.has(node)
  }

  /** Whether the loss of `place` in `node` is recorded. */
  holds(node: Node, place: string | null): boolean {
    return this.places.get(node)?.includes(place) === true
  }

  /** The fields of `node` whose loss is recorded. */
  fieldsOf(node: Node): string[] {
    return this.places.get(node)?.filter((place) => place !== null) ?? []
  }

  add(node: Node, place: string | null): void {
    this.places.set(node, [...this.places.get(node) ?? [], place])
  }

  /** Takes back the loss of `place`, which is recorded once at most. */
  drop(node: Node, place: string | null): void {
    const kept = this.places.get(node)?.filter((each) => each !== place) ?? []
    if (kept.length > 0) this.places.set(node, kept)
    else this.places.delete(node)
  }

  [Symbol.iterator](): Iterator<Node> {
    return this.places.keys()
  }
}
