import { disclosure } from '../../src/extensions/forwarded-content.ts'
import type { ExtensionBundle } from '../../src/extensions/standard/bundle.ts'
import { detailsExtension } from '../../src/extensions/standard/details.ts'
import { element, type ElementOutput, type OutputAttribute, type OutputNode, text } from '../../src/extensions/output.ts'
import type { BlockExtensionNode, ExtensionRenderer, ExtensionRenderHost, Node } from '../../src/index.ts'
import { authorAttrs, withClass } from '../common/attrs.ts'

/**
 * A block element whose first child and body stand on lines of their own: the host indents the first line (C2-H-042),
 * the renderer the later ones.
 */
export function container(name: string, attributes: readonly OutputAttribute[], inner: OutputNode, body: readonly Node[],
  host: ExtensionRenderHost): ElementOutput {
  const indent = '  '.repeat(host.blockDepth)
  const children: OutputNode[] = [text(`\n${indent}  `), inner]
  if (body.length > 0) children.push(text('\n'), host.blocks(body, host.blockDepth + 1))
  children.push(text(`\n${indent}`))
  return element(name, attributes, children)
}

function isBlank(node: Node | undefined): boolean {
  return node?.type === 'soft_break' || (node?.type === 'text' && node.value.trim() === '')
}

/** The title without the whitespace at its two ends, as the summary writes it. */
export function trimmedTitle(nodes: readonly Node[]): Node[] {
  const title = [...nodes]
  while (isBlank(title[0])) title.shift()
  while (isBlank(title.at(-1))) title.pop()
  const first = title[0]
  if (first?.type === 'text') title[0] = { ...first, value: first.value.trimStart() }
  const last = title.at(-1)
  if (last?.type === 'text') title[title.length - 1] = { ...last, value: last.value.trimEnd() }
  return title
}

/** The title slot of a titled div of the catalog (C2-X-065), or its label when it is empty. */
export function titleOutput(node: BlockExtensionNode, host: ExtensionRenderHost, label: string): OutputNode {
  const title = trimmedTitle(node.slots?.['title'] ?? [])
  return title.length === 0 ? text(label) : host.inlines(title)
}

export function nodeAttrs(node: BlockExtensionNode, host: ExtensionRenderHost, base?: string): OutputAttribute[] {
  return [...authorAttrs(base === undefined ? node.attrs : withClass(node.attrs, base)),
    ...host.attributes(node, { block: true, bare: true })]
}

/** The disclosure element of a titled div; `open` is added in static mode unless authored. */
export function renderDisclosure(node: BlockExtensionNode, host: ExtensionRenderHost, label: string, base?: string): ElementOutput {
  const authoredOpen = node.attrs?.keyValues?.some(([key]) => key.toLowerCase() === 'open') === true
  const open: OutputAttribute[] = host.mode === 'static' && !authoredOpen ? [['open', true]] : []
  return container('details', [...open, ...nodeAttrs(node, host, base)],
    element('summary', [], [titleOutput(node, host, label)]), node.slots?.['body'] ?? [], host)
}

function renderDetails(node: Parameters<NonNullable<ExtensionRenderer['render']>>[0], host: ExtensionRenderHost): OutputNode {
  if (node.type !== 'block_extension') throw new TypeError('carve.details is a block extension')
  return renderDisclosure(node, host, host.labels['carve.details'] ?? 'Details')
}

export const detailsRenderer: ExtensionRenderer = disclosure({ version: '1', render: renderDetails, buildTime: renderDetails })

/** `::: details "Title"` as a native disclosure; static mode writes it expanded. */
export function details(): ExtensionBundle {
  return { extensions: [detailsExtension], renderers: { 'carve.details': detailsRenderer } }
}
