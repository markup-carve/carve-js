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
 * One walk over the finished tree, so a deep nesting costs linear time.
 */
export function repairNestedGroups(children: unknown[], context: HtmlContext,
  origins: ReadonlyMap<FigureGroupNode, Html.Element>): void {
  const stack: [unknown[], boolean][] = [[children, false]]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [list, inside] = entry
    for (let index = 0; index < list.length; index += 1) {
      const item = list[index]
      if (!isNode(item)) continue
      const group = item['type'] === 'figure_group'
      if (group && inside) {
        const origin = origins.get(item as unknown as FigureGroupNode)
        if (origin !== undefined) report(context, origin, 'import-structure-repaired', 'A figure group inside a figure group read as a div')
        list[index] = nestedGroupDiv(item as unknown as FigureGroupNode)
      }
      pushFields(list[index] as Node, inside || group, stack)
    }
  }
}

function pushFields(node: Node, inside: boolean, stack: [unknown[], boolean][]): void {
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) stack.push([value, inside])
    else if (isNode(value) && 'type' in value) stack.push([[value], inside])
  }
}
