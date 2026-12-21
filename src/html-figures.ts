// C2-H-062, C2-H-063: a captioned block written as a figure, and the attributes that stay on the block inside it.
import { rememberFence } from './html-highlights.ts'
import { rendererOrigin } from './resolve-extension.ts'
import { type Attrs, type BlockQuoteNode, type CaptionNode, type CodeBlockNode, type Node, type ParagraphNode } from './ast.ts'
import { type BlockWriter, type Render } from './html-attributes.ts'
import { captionLine, line, tag, writeBlocks } from './html-block-core.ts'

const LINE_NUMBERS = 'line-numbers'
export const LINE_KEYS: ReadonlySet<string> = new Set(['data-line-start', 'data-highlight'])

export type CaptionedBlock = (ParagraphNode | CodeBlockNode | BlockQuoteNode) & { caption: CaptionNode }

/** C2-A-082: an image paragraph, a math block, a code block or a quote that carries a caption. */
export function isCaptionedBlock(node: Node): node is CaptionedBlock {
  return (node.type === 'paragraph' || node.type === 'code_block' || node.type === 'block_quote') && node.caption !== undefined
}

/**
 * C2-H-062, C2-H-063: `<figure>` around the block and its `<figcaption>`. The figure carries the attributes, the
 * language, the direction and the first line of the block; the block inside carries only what it generates and the
 * line of its own markup.
 */
export function* captioned(r: Render, node: CaptionedBlock, level: number, base: readonly string[], origin: Node = node): BlockWriter {
  const [outer, kept] = node.type === 'code_block' ? splitAttrs(node.attrs, LINE_KEYS) : [node.attrs, undefined]
  const figure = outer === node.attrs ? node : withAttrs(node, outer)
  line(r, level, `<figure${tag(r, figure, { base, origin })}>`)
  const inner: ParagraphNode | CodeBlockNode | BlockQuoteNode = { ...node }
  if (inner.type === 'code_block' && r.settings.codeBlockRenderer) rememberFence(inner, rendererOrigin(origin))
  delete inner.caption
  delete inner.attrs
  delete inner.lang
  delete inner.dir
  if (kept !== undefined) inner.attrs = kept
  const pos = node.pos
  const markup = r.resolution.markupLines.get(rendererOrigin(node))
  if (pos !== undefined && markup !== undefined) inner.pos = { ...pos, startLine: markup }
  yield* writeBlocks(r, [inner], level + 1)
  yield* captionLine(r, node.caption, 'figcaption', level + 1)
  line(r, level, '</figure>')
}

/** C2-H-063: the line options of a captioned code block (C2-H-211) stay on its `<pre>`; the rest go on the figure. */
export function splitAttrs(attrs: Attrs | undefined, keys: ReadonlySet<string>): [Attrs | undefined, Attrs | undefined] {
  if (attrs === undefined) return [undefined, undefined]
  const classes = attrs.classes ?? []
  const keyValues = attrs.keyValues ?? []
  // C2-H-013: attribute names compare without regard to ASCII letter case.
  const isLineKey = ([key]: readonly [string, string]): boolean => keys.has(key.replace(/[A-Z]/g, (c) => c.toLowerCase()))
  if (!classes.includes(LINE_NUMBERS) && !keyValues.some(isLineKey)) return [attrs, undefined]
  const outer: Attrs = {}
  const kept: Attrs = {}
  if (attrs.id !== undefined) outer.id = attrs.id
  const outerClasses = classes.filter((name) => name !== LINE_NUMBERS)
  if (outerClasses.length > 0) outer.classes = outerClasses
  if (outerClasses.length < classes.length) kept.classes = [LINE_NUMBERS]
  const outerKeys = keyValues.filter((pair) => !isLineKey(pair))
  const keptKeys = keyValues.filter(isLineKey)
  if (outerKeys.length > 0) outer.keyValues = outerKeys
  if (keptKeys.length > 0) kept.keyValues = keptKeys
  return [Object.keys(outer).length === 0 ? undefined : outer, kept]
}

export function withAttrs<T extends Node>(node: T, attrs: Attrs | undefined): T {
  const copy = { ...node }
  if (attrs === undefined) delete copy.attrs
  else copy.attrs = attrs
  return copy
}
