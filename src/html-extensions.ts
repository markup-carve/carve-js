// Extension blocks (C2-X-004, C2-X-035, C2-X-082), the host a renderer is called with, and the ids it generates (C2-X-044).
import {
  type Block, type BlockExtensionNode, captionedFence, type CaptionedFence, type DocumentNode, forEachSlot, type Inline,
  type InlineExtensionNode, type Node,
} from './ast.ts'
import { plainText } from './ast-text.ts'
import { NODE_TABLE } from './ast-validate.ts'
import { type ExtensionRenderHost } from './extensions/types.ts'
import { attributes, escapeAttribute, escapeText, loss, prefixAttribute, type Render } from './html-attributes.ts'
import { captionLine, line, NO_CLASSES, tag, writeBlocks, writeBody } from './html-block-core.ts'
import { captioned, LINE_KEYS, splitAttrs, withAttrs } from './html-figures.ts'
import { inlineHtml } from './html-inline.ts'
import { attributesAct } from './include.ts'

/** C2-X-082: the keys of a captioned fence that its renderer reads (C2-X-059), which stay with its output. */
const RENDERER_KEYS: ReadonlySet<string> = new Set([...LINE_KEYS, 'alt', 'inline'])

function reportFallback(r: Render, node: BlockExtensionNode): void {
  if (r.failedExtension === node) return
  loss(r, node, 'extension-fallback-rendered', `Rendered the fallback of the extension "${node.name}", which has no matching renderer`)
}

/** C2-X-082: the figure of the captioned fence that `node` claimed, around what its renderer returns or the code block. */
function captionedExtension(r: Render, node: BlockExtensionNode, fence: CaptionedFence, level: number,
  base: readonly string[]): void {
  const [outer, kept] = splitAttrs(node.attrs, RENDERER_KEYS)
  const { caption, ...code } = fence
  const inner = withAttrs({ ...node, fallback: [code] }, kept)
  delete inner.lang
  delete inner.dir
  const markup = r.resolution.markupLines.get(node)
  if (node.pos !== undefined && markup !== undefined) inner.pos = { ...node.pos, startLine: markup }
  const rendered = r.renderExtension(inner, level + 1, node)
  if (rendered === null) {
    reportFallback(r, node)
    const block = withAttrs({ ...fence }, node.attrs)
    if (node.lang !== undefined) block.lang = node.lang
    if (node.dir !== undefined) block.dir = node.dir
    if (node.pos !== undefined) block.pos = node.pos
    if (markup !== undefined) r.resolution.markupLines.set(block, markup)
    return captioned(r, block, level, base, node)
  }
  line(r, level, `<figure${tag(r, withAttrs(node, outer), { base, origin: node })}>`)
  line(r, level + 1, rendered)
  captionLine(r, caption, 'figcaption', level + 1)
  line(r, level, '</figure>')
}

/** C2-X-004: an extension this engine does not know renders through its fallback. */
export function blockExtension(r: Render, node: BlockExtensionNode, level: number, base: readonly string[] = NO_CLASSES): void {
  const fence = captionedFence(node)
  if (fence !== undefined) return captionedExtension(r, node, fence, level, base)
  const rendered = r.renderExtension(node, level)
  if (rendered !== null) { line(r, level, rendered); return }
  reportFallback(r, node)
  // C2-X-035: the attributes of the node go on a div around its fallback.
  const tag = attributes(r, node, {})
  if (tag === '') return writeBlocks(r, node.fallback, level)
  line(r, level, `<div${tag}>`)
  writeBody(r, node.fallback, level + 1)
  line(r, level, '</div>')
}

function isBlockNode(node: Node): node is Block {
  return NODE_TABLE.BLOCKS.includes(node.type)
}

function isInlineNode(node: Node): node is Inline {
  return NODE_TABLE.INLINES.includes(node.type)
}

function rendererHost(r: Render, blockDepth: number, captioned: boolean): ExtensionRenderHost {
  return {
    blocks: (nodes, depth = 0) => {
      const previous = r.out
      const bidi = r.bidi
      const count = r.count
      r.bidi = true
      let html = ''
      try {
        for (const node of nodes.filter(isBlockNode)) {
          r.out = ''
          writeBlocks(r, [node], depth)
          if (r.out === '') continue
          // carve-js#5637: no fixed indent cut; a raw HTML line is written at its own column (C2-H-134).
          html += (html === '' ? '' : '\n') + r.out.slice(1)
        }
        return html
      } finally {
        r.out = previous
        r.bidi = bidi
        r.count = count
      }
    },
    inlines: (nodes) => {
      const bidi = r.bidi
      r.bidi = true
      try { return inlineHtml(r, nodes.filter(isInlineNode)) }
      finally { r.bidi = bidi }
    },
    plainText: (nodes) => plainText(nodes.filter(isInlineNode)),
    escapeText,
    escapeAttribute,
    attribute: (name, value, element) => escapeAttribute(r.settings.idPrefix === '' ? value :
      prefixAttribute(r.settings.idPrefix, name, value, element)),
    attributes: (node, options) => attributes(r, node, options ?? {}),
    nextId: (prefix, writtenSuffixes) => nextExtensionId(r, prefix, writtenSuffixes),
    labels: r.settings.labels,
    profile: r.settings.profile,
    mode: r.settings.mode,
    urlPolicy: r.settings.urlPolicy,
    sourceLines: r.settings.sourceLines,
    blockDepth,
    captioned,
  }
}

function useId(used: Render['usedIds'], id: string): void {
  const add = (set: Set<string>, value: string): void => {
    if (set.has(value)) return
    set.add(value)
    used.log.push([set, value])
  }
  add(used.ids, id)
  for (let at = id.indexOf('-'); at >= 0; at = id.indexOf('-', at + 1)) add(used.prefixes, id.slice(0, at))
}

/** C2-X-044: a generated id is neither an id in use nor the start of one followed by `-`. */
function nextExtensionId(r: Render, prefix: string, writtenSuffixes?: readonly string[]): string {
  let candidate = ''
  do { candidate = `${prefix}-${++r.extensionIds}` }
  while (writtenSuffixes === undefined
    ? r.usedIds.ids.has(candidate) || r.usedIds.prefixes.has(candidate)
    : writtenSuffixes.some((suffix) => r.usedIds.ids.has(`${candidate}${suffix}`)))
  useId(r.usedIds, candidate)
  for (const suffix of writtenSuffixes ?? []) useId(r.usedIds, `${candidate}${suffix}`)
  return candidate
}

export function authoredIds(document: DocumentNode): Render['usedIds'] {
  const used: Render['usedIds'] = { ids: new Set(), prefixes: new Set(), log: [] }
  const visit = (node: Node): void => {
    if (node.attrs?.id !== undefined && attributesAct(node)) useId(used, node.attrs.id)
    if (node.type === 'heading' && node.generatedId !== undefined) useId(used, node.generatedId)
    forEachSlot(node, (nodes) => { for (const child of nodes) visit(child) }, undefined, document.extensions)
  }
  visit(document)
  return used
}

/** The state of a render that a failed renderer call puts back (C2-X-050). */
interface RenderCheckpoint {
  out: string
  count: number
  bidi: boolean
  extensionIds: number
  idCount: number
  lossCount: number
  nodeCount: number
  linkDepth: number
  linkNotes: string[]
  abbrDepth: number
  backlinkHost: Render['backlinkHost']
  backlinks: string
  longDescriptions: Block[][]
}

function checkpoint(r: Render): RenderCheckpoint {
  return { out: r.out, count: r.count, bidi: r.bidi, extensionIds: r.extensionIds,
    idCount: r.usedIds.log.length, lossCount: r.losses.entries.length, nodeCount: r.losses.nodes.length,
    linkDepth: r.linkDepth, linkNotes: r.linkNotes.slice(), abbrDepth: r.abbrDepth,
    backlinkHost: r.backlinkHost, backlinks: r.backlinks, longDescriptions: r.longDescriptions.slice() }
}

function restore(r: Render, before: RenderCheckpoint): void {
  r.out = before.out
  r.count = before.count
  r.bidi = before.bidi
  r.extensionIds = before.extensionIds
  for (const [set, value] of r.usedIds.log.splice(before.idCount)) set.delete(value)
  r.losses.entries.length = before.lossCount
  r.losses.nodes.length = before.nodeCount
  r.linkDepth = before.linkDepth
  r.linkNotes = before.linkNotes
  r.abbrDepth = before.abbrDepth
  r.backlinkHost = before.backlinkHost
  r.backlinks = before.backlinks
  r.longDescriptions = before.longDescriptions
}

/**
 * The output of the renderer of `node` for the mode of the render, or null where none matches its name and version or
 * the renderer fails; a failure undoes what the call wrote and is reported as a loss on `claimed` or `node`.
 */
export function callRenderer(r: Render, node: BlockExtensionNode | InlineExtensionNode, level = 0,
  claimed?: BlockExtensionNode): string | null {
  const renderer = r.settings.renderers[node.name]
  if (renderer === undefined || renderer.version !== node.version) return null
  const channel = r.settings.mode === 'static' ? renderer.buildTime : renderer.render
  if (channel === undefined) return null
  const before = checkpoint(r)
  try {
    const result: unknown = channel(node, rendererHost(r, level, claimed !== undefined))
    if (typeof result !== 'string') throw new TypeError('renderer returned a value that is not a string')
    return result
  } catch (error) {
    restore(r, before)
    const detail = error instanceof Error ? error.message : String(error)
    // C2-X-050: resolution visited the slots, so the fallback is written unresolved.
    const message = `the extension ${node.name} renderer failed: ${detail}; its fallback is written unresolved`
    loss(r, claimed ?? node, 'extension-renderer-failed', message)
    r.failedExtension = claimed ?? node
    return null
  }
}
