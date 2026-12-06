// HTML figure and panel reading.
import { block, blockChildren, flow } from './html.ts'
import { table } from './html-table.ts'
import { type DefaultTreeAdapterTypes as Html } from 'parse5'

import type { Attrs, Block, CaptionNode, FigureGroupNode, ImageNode } from '../../src/index.ts'

import {
  attrs, classList, content, elements, hasLanguage, isElement, report, withoutClasses, withoutKeys, type HtmlContext,
  type MappedAttrs
} from './html-dom.ts'


export function figureCaption(node: Html.Element, context: HtmlContext): CaptionNode {
  const children = blockChildren(node, context)
  // A caption line reads its direct paragraph without a block presentation role. A paragraph with its own caption
  // still needs that role to keep the nested caption valid.
  for (const child of children) if (child.type === 'paragraph' && child.caption === undefined) delete child.role
  return { type: 'caption', children, ...attrs(context, node) }
}

/**
 * C2-H-199, C2-H-063, C2-H-064: a figure, a figure group and its panels; a table panel wraps the table bare. A figure
 * that holds one block that can carry a caption is that block, with the caption in its slot and the attributes of
 * the figure (C2-A-082, C2-A-183); any other figure is a figure group of its blocks.
 */
export function figure(node: Html.Element, context: HtmlContext, drop: readonly string[] = []): Block {
  const classes = classList(node)
  const group = classes[0] === 'carve-figure-group'
  const caption = elements(node).find(child => child.nodeName === 'figcaption')
  const nodes = content(node).filter(child => child !== caption)
  const children = group ? nodes.flatMap(child => isElement(child) && child.tagName === 'figure' ? [panel(child, context)]
    : block(child, context)) : flow(nodes, node, context)
  const captionPart = caption ? { caption: figureCaption(caption, context) } : {}
  if (group) return figureGroup(context, node, { type: 'figure_group', children, ...captionPart,
    ...withoutClasses(attrs(context, node), ['carve-figure-group']) })
  const own = withoutClasses(attrs(context, node), drop)
  const only = children.length === 1 ? children[0] : undefined
  if (caption !== undefined) joinCaptionedAlt(only, node, context)
  if (only !== undefined && takesCaption(only, caption !== undefined)) {
    const collapsed = { ...only, ...captionPart, ...merged(context, node, own, only) }
    return collapsed.type === 'figure_group' ? figureGroup(context, node, collapsed) : collapsed
  }
  return figureGroup(context, node, { type: 'figure_group', children, ...captionPart, ...own })
}

/** The image of a paragraph that only its wrapped alt text keeps from being a block image (C2-B-197). */
function wrappedImage(block: Block | undefined): ImageNode | undefined {
  if (block?.type !== 'paragraph' || block.children.length !== 1) return undefined
  const only = block.children[0]
  return only?.type === 'image' && only.refForm !== 'shortcut' && only.alt?.includes('\n') === true ? only : undefined
}

/** C2-M-043: only a block image takes a caption, so the alt text of a captioned image stands on one line. */
function joinCaptionedAlt(block: Block | undefined, node: Html.Element, context: HtmlContext): void {
  const image = wrappedImage(block)
  if (image === undefined || block?.type !== 'paragraph') return
  joinAltLines(image)
  block.role = 'image'
  report(context, node, 'import-whitespace-normalized', 'Line break in the alt text of a captioned image read as a space')
}

export function joinAltLines(image: ImageNode): boolean {
  if (image.alt?.includes('\n') !== true) return false
  image.alt = image.alt.replaceAll('\n', ' ')
  return true
}

export function figureGroup(context: HtmlContext, node: Html.Element, group: FigureGroupNode): FigureGroupNode {
  context.figureGroups ??= new Map()
  context.figureGroups.set(group, node)
  return group
}

/**
 * C2-M-043, C2-H-199: the attributes of a figure and of its block, merged as consecutive attribute blocks are, the
 * figure's first: classes add up, and an id, a key, a `lang` or a `dir` of the block replaces the figure's, which is
 * dropped and reported.
 */
function merged(context: HtmlContext, node: Html.Element, figure: MappedAttrs, block: Block): MappedAttrs {
  const inner: MappedAttrs = {}
  if ('attrs' in block && block.attrs !== undefined) inner.attrs = block.attrs
  if (block.lang !== undefined) inner.lang = block.lang
  if (block.dir !== undefined) inner.dir = block.dir
  for (let replaced = replacedFigureCount(figure, inner); replaced > 0; replaced--) {
    report(context, node, 'import-attribute-dropped', 'A figure attribute that the captioned block replaces dropped')
  }
  const result: MappedAttrs = {}
  const replaced = hasLanguage(inner)
  const outer = replaced ? withoutKeys(figure, ['lang']) : figure
  const attrsOut = mergedAttrs(outer.attrs ?? {}, inner.attrs ?? {})
  if (attrsOut !== undefined) result.attrs = attrsOut
  const lang = replaced ? inner.lang : figure.lang
  const dir = inner.dir ?? figure.dir
  if (lang !== undefined) result.lang = lang
  if (dir !== undefined) result.dir = dir
  return result
}

function replacedFigureCount(figure: MappedAttrs, inner: MappedAttrs): number {
  const outer = figure.attrs ?? {}
  const own = inner.attrs ?? {}
  const keys = new Set((own.keyValues ?? []).map(([name]) => name))
  return Number(hasLanguage(figure) && hasLanguage(inner)) +
    Number(figure.dir !== undefined && inner.dir !== undefined) +
    Number(outer.id !== undefined && own.id !== undefined) +
    (outer.keyValues ?? []).filter(([key]) => key !== 'lang' && keys.has(key)).length
}

function mergedAttrs(outer: Attrs, own: Attrs): Attrs | undefined {
  const result: Attrs = {}
  const id = own.id ?? outer.id
  if (id !== undefined) result.id = id
  const classes = [...outer.classes ?? [], ...own.classes ?? []]
  if (classes.length > 0) result.classes = classes
  const keys = new Map([...outer.keyValues ?? [], ...own.keyValues ?? []])
  if (keys.size > 0) result.keyValues = [...keys]
  return Object.keys(result).length > 0 ? result : undefined
}

/** C2-M-043, C2-A-082: the blocks with a caption slot, which the figure's caption may fill; a figure group is one. */
function takesCaption(block: Block, captioned: boolean): boolean {
  if (!captioned && wrappedImage(block) !== undefined) return true
  const slot = block.type === 'code_block' || block.type === 'block_quote' || block.type === 'table'
    || block.type === 'figure_group' || (block.type === 'paragraph' && block.role !== undefined)
  return slot && (!captioned || !('caption' in block) || block.caption === undefined)
}

export function panel(node: Html.Element, context: HtmlContext): Block {
  const inner = elements(node)
  const only = inner.length === 1 ? inner[0] : undefined
  if (classList(node)[0] === 'carve-figure-panel' && only?.tagName === 'table' && node.attrs.length === 1) return table(only, context)
  return figure(node, context, classList(node)[0] === 'carve-figure-panel' ? ['carve-figure-panel'] : [])
}
