// C2-X-083: the structured output of an extension renderer, which the host checks and serializes.
import { type Node } from '../ast.ts'

/** An attribute of an output element: a string value, or `true` for the bare name. */
export type OutputAttribute = readonly [name: string, value: string | true]

export interface ElementOutput {
  readonly type: 'element'
  readonly name: string
  readonly attributes?: readonly OutputAttribute[]
  readonly children?: readonly OutputNode[]
}

export interface TextOutput {
  readonly type: 'text'
  readonly value: string
}

export interface FragmentOutput {
  readonly type: 'fragment'
  readonly children: readonly OutputNode[]
}

/** Tree nodes the core renders with all its checks, as `blocks(nodes, depth)` or `inlines(nodes)` would. */
export interface ContentOutput {
  readonly type: 'content'
  readonly nodes: readonly Node[]
  readonly block: boolean
  readonly depth?: number
}

/** C2-X-086: HTML written unchanged, only from a renderer registered with `trustedRaw`. */
export interface RawOutput {
  readonly type: 'raw'
  readonly html: string
}

export type OutputNode = ElementOutput | TextOutput | FragmentOutput | ContentOutput | RawOutput

export function element(name: string, attributes: readonly OutputAttribute[] = [],
  children: readonly OutputNode[] = []): ElementOutput {
  return { type: 'element', name, attributes, children }
}

export function text(value: string): TextOutput {
  return { type: 'text', value }
}

export function fragment(children: readonly OutputNode[]): FragmentOutput {
  return { type: 'fragment', children }
}

export function raw(html: string): RawOutput {
  return { type: 'raw', html }
}
