import { disclosure } from '../../src/extensions/forwarded-content.ts'
import type { ExtensionBundle } from '../../src/extensions/standard/bundle.ts'
import { spoilerExtensions } from '../../src/extensions/standard/details.ts'
import { element, type OutputNode } from '../../src/extensions/output.ts'
import type { ExtensionRenderer, ExtensionRenderHost, RenderFunction } from '../../src/index.ts'
import { authorAttrs, withClass } from '../common/attrs.ts'
import { container, nodeAttrs, renderDisclosure, titleOutput } from './details.ts'

type ExtensionNode = Parameters<RenderFunction>[0]

// C2-X-064: `carve.spoiler` holds its content in `children` and a copy in its fallback; the renderer writes `children`.
function inlineSpoiler(node: ExtensionNode, host: ExtensionRenderHost, revealed: boolean): OutputNode {
  if (node.type !== 'inline_extension') throw new TypeError('carve.spoiler is an inline extension')
  const attrs = revealed ? withClass(withClass(node.attrs, 'spoiler-revealed'), 'spoiler') : withClass(node.attrs, 'spoiler')
  return element('span', authorAttrs(attrs), [host.inlines(node.children)])
}

const inlineRenderer: ExtensionRenderer = {
  version: '1',
  render: (node, host) => inlineSpoiler(node, host, false),
  // Hiding means nothing offline, so static output is revealed.
  buildTime: (node, host) => inlineSpoiler(node, host, true),
}

const blockRenderer: ExtensionRenderer = disclosure({
  version: '1',
  render(node, host) {
    if (node.type !== 'block_extension') throw new TypeError('carve.spoilerBlock is a block extension')
    return renderDisclosure(node, host, host.labels['carve.spoilerBlock'] ?? 'Spoiler', 'spoiler')
  },
  buildTime(node, host) {
    if (node.type !== 'block_extension') throw new TypeError('carve.spoilerBlock is a block extension')
    const heading = element('h3', [['class', 'spoiler-title']], [titleOutput(node, host, host.labels['carve.spoilerBlock'] ?? 'Spoiler')])
    const base = { ...node, attrs: withClass(node.attrs, 'spoiler-revealed') }
    return container('section', nodeAttrs(base, host, 'spoiler'), heading, node.slots?.['body'] ?? [], host)
  },
})

/** `:spoiler[text]` and `::: spoiler "Title"`: hidden by the host stylesheet or a disclosure, revealed in static mode. */
export function spoiler(): ExtensionBundle {
  return { extensions: spoilerExtensions, renderers: { 'carve.spoiler': inlineRenderer, 'carve.spoilerBlock': blockRenderer } }
}
