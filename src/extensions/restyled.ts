import type { Attrs, Node } from '../ast.ts'
import { setStandIn, standIn } from '../diagnostics.ts'
import type { OutputAttribute } from './output.ts'
import type { ExtensionRenderHost } from './types.ts'

/** A copy of `node` with other attributes, for `host.attributes()`; a loss on it is reported at `node`. */
export function restyled<N extends Node>(node: N, attrs: Attrs): N {
  const copy = { ...node, attrs }
  setStandIn(copy, standIn(node))
  return copy
}

/**
 * The attributes of a block element for `node` with `attrs`, and the `generated` ones, which it does not author, behind them.
 * C2-H-161: a generated value is no authored one, so the host places an empty value and the given one replaces it.
 */
export function withGenerated(host: ExtensionRenderHost, node: Node, attrs: Attrs | undefined,
  generated: readonly (readonly [string, string])[], block = true): OutputAttribute[] {
  if (generated.length === 0) return host.attributes(attrs === undefined ? node : restyled(node, attrs), { block })
  const values = new Map(generated)
  const keyValues = [...attrs?.keyValues ?? [], ...generated.map(([name]): [string, string] => [name, ''])]
  return host.attributes(restyled(node, { ...attrs, keyValues }), { block })
    .map(([name, value]) => [name, values.get(name) ?? value])
}
