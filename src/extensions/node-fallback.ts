// C2-X-035: the fallback that a renderer chooses for its node. Free of the core, so an extension entry can import it.
import type { BlockExtensionNode, InlineExtensionNode } from '../ast.ts'
import { blockIndent, relativeBlocks } from './block-indent.ts'
import { element, type OutputNode, text } from './output.ts'
import type { ExtensionRenderHost } from './types.ts'

/** C2-H-017: an attribute that the host drops still counts, so the element stays without it. */
function needsElement({ attrs, lang, dir }: BlockExtensionNode | InlineExtensionNode, written: number): boolean {
  return written > 0 || attrs !== undefined || lang !== undefined || dir !== undefined
}

/** The fallback of `node` as the host writes it without a renderer: its attributes go on a span or a div around it. */
export function nodeFallback(node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode {
  // C2-X-082: the host writes the attributes of a captioned node on its figure.
  const attributes = host.captioned ? [] : host.attributes(node, { block: node.type === 'block_extension' })
  // C2-H-016: the source line alone adds no div.
  const bare = host.captioned || !needsElement(node, attributes.filter(([name]) => name !== 'data-source-line').length)
  if (node.type === 'inline_extension') {
    const content = host.inlines(node.fallback ?? [])
    return bare ? content : element('span', attributes, [content])
  }
  if (bare) return host.blocks(node.fallback)
  return element('div', attributes, [text('\n'), relativeBlocks(host, node.fallback, 1), text(`\n${blockIndent(host)}`)])
}
