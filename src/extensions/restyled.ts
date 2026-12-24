import type { Attrs, Node } from '../ast.ts'
import { setStandIn, standIn } from '../diagnostics.ts'

/** A copy of `node` with other attributes, for `host.attributes()`; a loss on it is reported at `node`. */
export function restyled<N extends Node>(node: N, attrs: Attrs): N {
  const copy = { ...node, attrs }
  setStandIn(copy, standIn(node))
  return copy
}
