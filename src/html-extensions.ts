// Extension blocks (C2-X-004, C2-X-035, C2-X-082), the host a renderer is called with, and the ids it generates (C2-X-044).
import {
  type Block, type BlockExtensionNode, captionedFence, type CaptionedFence, type DocumentNode, forEachSlot, type Inline,
  type InlineExtensionNode, type Node,
} from './ast.ts'
import { plainText } from './ast-text.ts'
import { deferGroupIds } from './extensions/group-id.ts'
import { type OutputNode } from './extensions/output.ts'
import { DeferredOutput } from './html-placement.ts'
import { MAX_TREE_DEPTH, NODE_TABLE } from './ast-validate.ts'
import { walkPlaces } from './diagnostics.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { SNIPPET_DEPTH } from './snippet-expand.ts'
import { type ExtensionRenderHost } from './extensions/types.ts'
import { attributePairs, attributes, type BlockWriter, type ContentWriter, loss, type Render } from './html-attributes.ts'
import { admitsSvgDataSource, checkOutput, serializeOutput } from './html-extension-output.ts'
import { captionLine, line, NO_CLASSES, tag, writeBlocks, writeBody } from './html-block-core.ts'
import { captioned, LINE_KEYS, splitAttrs, withAttrs } from './html-figures.ts'
import { attributesAct } from './include.ts'
import { rendererOrigin, rendererView, unresolveFallback } from './resolve-extension.ts'

/** C2-X-082: the keys of a captioned fence that its renderer reads (C2-X-059), which stay with its output. */
const RENDERER_KEYS: ReadonlySet<string> = new Set([...LINE_KEYS, 'alt', 'inline'])

function reportFallback(r: Render, node: BlockExtensionNode): void {
  if (r.failedExtension === node) return
  loss(r, node, 'extension-fallback-rendered', `Rendered the fallback of the extension "${node.name}", which has no matching renderer`)
}

/** C2-X-082: the figure of the captioned fence that `node` claimed, around what its renderer returns or the code block. */
function* captionedExtension(r: Render, node: BlockExtensionNode, fence: CaptionedFence, level: number,
  base: readonly string[]): BlockWriter {
  const [outer, kept] = splitAttrs(node.attrs, RENDERER_KEYS)
  const { caption, ...code } = fence
  const inner = withAttrs({ ...node, fallback: [code] }, kept)
  delete inner.lang
  delete inner.dir
  const markup = r.resolution.markupLines.get(rendererOrigin(node))
  if (node.pos !== undefined && markup !== undefined) inner.pos = { ...node.pos, startLine: markup }
  const rendered = yield* callRenderer(r, inner, level + 1, node)
  if (rendered === null) {
    reportFallback(r, node)
    const block = withAttrs({ ...fence }, node.attrs)
    if (node.lang !== undefined) block.lang = node.lang
    if (node.dir !== undefined) block.dir = node.dir
    if (node.pos !== undefined) block.pos = node.pos
    if (markup !== undefined) r.resolution.markupLines.set(block, markup)
    return yield* captioned(r, block, level, base, node)
  }
  line(r, level, `<figure${tag(r, withAttrs(node, outer), { base, origin: node })}>`)
  line(r, level + 1, rendered)
  yield* captionLine(r, caption, 'figcaption', level + 1)
  line(r, level, '</figure>')
}

/** C2-X-004: an extension this engine does not know renders through its fallback. */
export function* blockExtension(r: Render, node: BlockExtensionNode, level: number, base: readonly string[] = NO_CLASSES): BlockWriter {
  const fence = captionedFence(node)
  if (fence !== undefined) return yield* captionedExtension(r, node, fence, level, base)
  const rendered = yield* callRenderer(r, node, level)
  if (rendered !== null) { line(r, level, rendered); return }
  reportFallback(r, node)
  // C2-X-035: the attributes of the node go on a div around its fallback.
  const tag = attributes(r, node, {})
  function* writeFallback(): BlockWriter {
    if (tag === '') return yield* writeBlocks(r, node.fallback, level)
    line(r, level, `<div${tag}>`)
    yield* writeBody(r, node.fallback, level + 1)
    line(r, level, '</div>')
  }
  const restoreRefs = r.failedExtension === node ? unresolveFallback(node) : undefined
  try { yield* writeFallback() } finally { restoreRefs?.() }
}

function rendererHost(r: Render, blockDepth: number, captioned: boolean): ExtensionRenderHost {
  const host: ExtensionRenderHost = {
    blocks: (nodes, depth) => ({ type: 'content', nodes, block: true, ...(depth === undefined ? {} : { depth }) }),
    inlines: (nodes) => ({ type: 'content', nodes, block: false }),
    plainText: (nodes) => plainText(nodes.filter(isInlineNode)),
    attributes: (node, options) => attributePairs(r, node, { ...options, origin: rendererOrigin(node) }),
    nextId: (prefix, writtenSuffixes) => nextExtensionId(r, prefix, writtenSuffixes),
    labels: r.settings.labels,
    profile: r.settings.profile,
    mode: r.settings.mode,
    urlPolicy: r.settings.urlPolicy,
    sourceLines: r.settings.sourceLines,
    blockDepth,
    captioned,
  }
  if (r.notePlacement || r.noteOutput) deferGroupIds(host, (prefix, suffixes) => {
    const later = r.notePlacement ? r.notePlacement.deferred ??= new DeferredOutput() : r.noteOutput
    if (!later) return host.nextId(prefix, suffixes)
    return prefix + '-' + later.add(() => host.nextId(prefix, suffixes).slice(prefix.length + 1))
  })
  return host
}

function isInlineNode(node: Node): node is Inline {
  return NODE_TABLE.INLINES.includes(node.type)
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
  walkPlaces(document, ({ node }) => {
    if (node.attrs?.id !== undefined && attributesAct(node)) useId(used, node.attrs.id)
    if (node.type === 'heading' && node.generatedId !== undefined) useId(used, node.generatedId)
  })
  return used
}

/** The state of a render that a failed renderer call puts back (C2-X-050). */
interface RenderCheckpoint {
  out: string
  count: number
  bidi: boolean
  extensionIds: number
  derived: Render['derived']
  idCount: number
  lossCount: number
  nodeCount: number
  discardedCount: number
  noteCount: number
  linkDepth: number
  linkSnippet: number | undefined
  linkNotes: string[]
  abbrDepth: number
  backlinkHost: Render['backlinkHost']
  backlinks: string
  longDescriptions: Block[][]
}

function checkpoint(r: Render): RenderCheckpoint {
  return { out: r.out, count: r.count, bidi: r.bidi, extensionIds: r.extensionIds, derived: { ...r.derived },
    discardedCount: r.discardedNoteRefs?.length ?? 0,
    noteCount: r.noteBodies?.length ?? 0, idCount: r.usedIds.log.length,
    lossCount: r.losses.entries.length, nodeCount: r.losses.nodes.length,
    linkDepth: r.linkDepth, linkSnippet: r.linkSnippet, linkNotes: r.linkNotes.slice(), abbrDepth: r.abbrDepth,
    backlinkHost: r.backlinkHost, backlinks: r.backlinks, longDescriptions: r.longDescriptions.slice() }
}

function restore(r: Render, before: RenderCheckpoint): void {
  r.out = before.out
  r.count = before.count
  r.bidi = before.bidi
  r.extensionIds = before.extensionIds
  Object.assign(r.derived, before.derived)
  for (const [set, value] of r.usedIds.log.splice(before.idCount)) set.delete(value)
  r.losses.entries.length = before.lossCount
  r.losses.nodes.length = before.nodeCount
  r.linkDepth = before.linkDepth
  r.linkSnippet = before.linkSnippet
  r.linkNotes = before.linkNotes
  if (r.discardedNoteRefs) r.discardedNoteRefs.length = before.discardedCount
  if (r.noteBodies) r.noteBodies.length = before.noteCount
  r.abbrDepth = before.abbrDepth
  r.backlinkHost = before.backlinkHost
  r.backlinks = before.backlinks
  r.longDescriptions = before.longDescriptions
}

/** Renderers can branch on blockDepth. Fresh copies still have to fit the deepest possible expanded path. */
function enterRenderer(r: Render, node: Node, level: number, captioned: boolean): () => void {
  // A claimed fence can return its uncaptioned code through the same renderer at the same depth.
  const key = captioned ? -level - 1 : level
  const active = r.activeExtensions ??= { nodes: new Map<Node, Set<number>>(), count: 0 }
  const depths = active.nodes.get(node) ?? new Set<number>()
  const limit = MAX_TREE_DEPTH + SNIPPET_DEPTH * DEPTH_CAP
  if (depths.has(key) || active.count >= limit) {
    throw new Error('recursive extension content')
  }
  depths.add(key)
  active.nodes.set(node, depths)
  active.count++
  return () => {
    active.count--
    depths.delete(key)
    if (depths.size === 0) active.nodes.delete(node)
  }
}

// C2-X-050: the failed renderer discarded the references resolution
// visited in its slots. Keep independent references to the same definition.
function discardNoteRefs(r: Render, root: BlockExtensionNode | InlineExtensionNode): void {
  if (!r.resolution.notes.length) return
  const pending: Node[] = [root]
  for (const node of pending) {
    if (node.type === 'footnote') continue
    const origin = rendererOrigin(node)
    if ((origin.type === 'footnote_ref' || origin.type === 'inline_footnote') && r.resolution.refIds.has(origin)) {
      (r.discardedNoteRefs ??= []).push(origin)
    }
    // C2-X-082: the host writes a claimed caption outside its own renderer.
    // An enclosing renderer failure discards that host output too.
    const fence = captionedFence(node)
    if (node !== root && fence) pending.push(fence.caption)
    forEachSlot(node, (children, step) => {
      if (step !== 'fallback') for (const child of children) pending.push(child)
    }, undefined, r.document.extensions)
  }
}

// A directive can lose its final note inside a nested inline claim. The
// inline host always has depth zero. Prepare the structured output once,
// leaving text, content and budget consumption to the ordinary serializer.
export function prepareInline(r: Render, node: InlineExtensionNode): void {
  const renderer = r.settings.renderers[node.name]
  if (!renderer || renderer.version !== node.version) return
  const channel = r.settings.mode === 'static' ? renderer.buildTime : renderer.render
  if (!channel) return
  const prepared = r.preparedInline ??= new WeakMap()
  const origin = rendererOrigin(node)
  if (prepared.has(origin)) return
  const before = checkpoint(r)
  try {
    const output = channel(rendererView(node), rendererHost(r, 0, false))
    checkOutput(output, renderer.trustedRaw === true)
    prepared.set(origin, output)
  } catch (error) {
    restore(r, before)
    prepared.set(origin, error instanceof Error ? error : new Error(String(error)))
    discardNoteRefs(r, node)
  }
}

function takePrepared(r: Render, node: BlockExtensionNode | InlineExtensionNode): OutputNode | undefined {
  if (!r.preparedInline || node.type !== 'inline_extension') return undefined
  const origin = rendererOrigin(node)
  const output = r.preparedInline.get(origin)
  r.preparedInline.delete(origin)
  if (output instanceof Error) throw output
  return output
}

/**
 * The output of the renderer of `node` for the mode of the render, or null where none matches its name and version or
 * the renderer fails; a failure undoes what the call wrote and is reported as a loss on `claimed` or `node`.
 */
export function* callRenderer(r: Render, node: BlockExtensionNode | InlineExtensionNode, level = 0,
  claimed?: BlockExtensionNode): ContentWriter<string | null> {
  const renderer = r.settings.renderers[node.name]
  if (renderer === undefined || renderer.version !== node.version) return null
  const channel = r.settings.mode === 'static' ? renderer.buildTime : renderer.render
  if (channel === undefined) return null
  const before = checkpoint(r)
  const leave = enterRenderer(r, rendererOrigin(node), level, claimed !== undefined)
  try {
    const output = takePrepared(r, node) ?? channel(rendererView(node), rendererHost(r, level, claimed !== undefined))
    checkOutput(output, renderer.trustedRaw === true)
    return yield* serializeOutput(r, output, { origin: claimed ?? node, svgDataSource: admitsSvgDataSource(renderer) })
  } catch (error) {
    restore(r, before)
    const detail = error instanceof Error ? error.message : String(error)
    // C2-X-050: resolution visited the slots, so the fallback is written unresolved.
    const message = `the extension ${node.name} renderer failed: ${detail}; its fallback is written unresolved`
    loss(r, claimed ?? node, 'extension-renderer-failed', message)
    discardNoteRefs(r, node)
    r.failedExtension = claimed ?? node
    return null
  } finally {
    leave()
  }
}
