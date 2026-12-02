import type { DefaultTreeAdapterTypes as Html } from 'parse5'
import type { DivNode, FigureGroupNode } from '../../src/index.ts'
import { report, type HtmlContext } from './html-dom.ts'

type Node = Record<string, unknown>

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** C2-M-118, C2-B-127: the div that source reads for a figure group nested in another one. */
function nestedGroupDiv(group: FigureGroupNode): DivNode {
  const { type: _type, caption, children, ...rest } = group
  const classes = ['figure', ...rest.attrs?.classes ?? []]
  return { ...rest, type: 'div', children: [...children, ...caption?.children ?? []], attrs: { ...rest.attrs, classes } }
}

/**
 * C2-M-118: every `figure_group` anywhere inside another one becomes the div of C2-B-127, reported at its figure.
 * One pre-order walk over the finished tree, so the reports follow the source and a deep nesting costs linear time.
 */
export function repairNestedGroups(children: unknown[], context: HtmlContext,
  origins: ReadonlyMap<FigureGroupNode, Html.Element>): void {
  const stack: Frame[] = [{ list: children, index: 0, inside: false }]
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    if (frame.index >= frame.list.length) {
      stack.pop()
      continue
    }
    const index = frame.index
    frame.index += 1
    const item = frame.list[index]
    if (!isNode(item)) continue
    const group = item['type'] === 'figure_group'
    if (group && frame.inside) {
      const origin = origins.get(item as unknown as FigureGroupNode)
      if (origin !== undefined) report(context, origin, 'import-structure-repaired', 'A figure group inside a figure group read as a div')
      frame.list[index] = nestedGroupDiv(item as unknown as FigureGroupNode)
    }
    pushFields(frame.list[index] as Node, frame.inside || group, stack)
  }
}

interface Frame { list: unknown[], index: number, inside: boolean }

function pushFields(node: Node, inside: boolean, stack: Frame[]): void {
  const lists: unknown[][] = []
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) lists.push(value)
    else if (isNode(value) && 'type' in value) lists.push([value])
  }
  for (const list of lists.reverse()) stack.push({ list, index: 0, inside })
}
