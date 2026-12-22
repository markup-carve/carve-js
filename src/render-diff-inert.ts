// C2-H-222: the output of an old-only region, without live HTML and ids.
import { type OutputNode } from './extensions/output.ts'
import { type ExtensionRenderer } from './extensions/types.ts'

/** C2-H-222: in an old-only region the `raw` output of a renderer is written as text. */
function inertOutput(output: OutputNode): OutputNode {
  if (typeof output !== 'object' || output === null) return output
  if (output.type === 'raw' && typeof output.html === 'string') return { type: 'text', value: output.html }
  if (output.type === 'element' && Array.isArray(output.children)) return { ...output, children: output.children.map(inertOutput) }
  if (output.type === 'fragment' && Array.isArray(output.children)) return { ...output, children: output.children.map(inertOutput) }
  return output
}

export function safeRenderer(renderer: ExtensionRenderer): ExtensionRenderer {
  const { render, buildTime } = renderer
  return { version: renderer.version,
    ...(render === undefined ? {} : { render: (node, host) => inertOutput(render(node, host)) }),
    ...(buildTime === undefined ? {} : { buildTime: (node, host) => inertOutput(buildTime(node, host)) }) } satisfies ExtensionRenderer
}

export function inert(html: string): string {
  return html.replace(/<[A-Za-z][^>]*>/g, (tag) =>
    tag.replace(/\s(?:id|name|data-carve-[\w-]+|data-source-[\w-]+)="[^"]*"/g, ''))
}
