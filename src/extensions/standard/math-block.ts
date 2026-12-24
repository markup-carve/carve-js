import type { BlockExtensionNode, InlineExtensionNode, Node } from '../../ast.ts'
import { element, type OutputNode, raw, text } from '../output.ts'
import type { ExtensionClaim, ExtensionRenderer, ExtensionRenderHost } from '../types.ts'
import type { ExtensionBundle } from './bundle.ts'
import { bareFallback, fenceSource } from './fenced-render.ts'
import { restyled } from '../restyled.ts'

export interface MathBlockOptions {
  /** Fence language that marks a display-math block. Default `math`. */
  language?: string
  /** C2-X-052: server-side math (MathML or HTML) for static mode; without it static mode writes the fallback. */
  build?: (tex: string, display: boolean) => string
}

function transform(claim: ExtensionClaim): BlockExtensionNode | null {
  if (claim.form !== 'fence') return null
  return { type: 'block_extension', name: 'carve.mathBlock', version: '1', children: [],
    payload: [{ format: 'application/x-tex', value: claim.value }], fallback: [bareFallback(claim.node)] }
}

function tex(node: BlockExtensionNode | InlineExtensionNode): string {
  const value = node.payload?.[0]?.value
  return typeof value === 'string' ? fenceSource(value) : ''
}

function mathElement(node: Node, host: ExtensionRenderHost, content: OutputNode): OutputNode {
  const keyValues: [string, string][] = [
    ...(node.attrs?.keyValues ?? []).filter(([name]) => name.toLowerCase() !== 'role'), ['role', 'math'],
  ]
  const attrs = { ...node.attrs, classes: ['math', 'display', ...(node.attrs?.classes ?? [])], keyValues }
  return element('div', host.attributes(restyled(node, attrs), { block: true }), [content])
}

/** A `math` fence as `<div class="math display">\[…\]</div>`, the delimiters KaTeX and MathJax read for `$$` math. */
export function mathBlock(options: MathBlockOptions = {}): ExtensionBundle {
  const language = options.language ?? 'math'
  const build = options.build
  // C2-X-086: the build output is HTML the host vouches for.
  const renderer: ExtensionRenderer = {
    version: '1',
    render: (node, host) => mathElement(node, host, text(`\\[${tex(node)}\\]`)),
    ...(build === undefined ? {} : {
      buildTime: (node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost) =>
        mathElement(node, host, raw(build(tex(node), true))),
      trustedRaw: true,
    }),
  }
  return {
    extensions: [{ name: 'carve.mathBlock', version: '1', matcher: { form: 'fence', name: language }, props: {}, slots: {},
      children: 'none', transform }],
    renderers: { 'carve.mathBlock': renderer },
  }
}
