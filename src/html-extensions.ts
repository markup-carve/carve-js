// Extension blocks (C2-X-004, C2-X-035, C2-X-082), the host a renderer is called with, and the ids it generates (C2-X-044).
import {
  type Block, type BlockExtensionNode, captionedFence, type CaptionedFence, type DocumentNode, forEachSlot, type Inline,
  type InlineExtensionNode, type Node,
} from './ast.ts'
import { generatedValue } from './html-diff-values.ts'
import { plainText } from './ast-text.ts'
import { deferGroupIds } from './extensions/group-id.ts'
import { deferIndent } from './extensions/block-indent.ts'
import { reportWith } from './extensions/render-report.ts'
import { deferredOutput } from './html-placement.ts'
import { MAX_TREE_DEPTH, NODE_TABLE } from './ast-validate.ts'
import { walkPlaces } from './diagnostics.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { SNIPPET_DEPTH } from './snippet-expand.ts'
import { type ExtensionRenderer, type ExtensionRenderHost } from './extensions/types.ts'
import {
  attributePairs, attributes, type BlockWriter, carriesAttributes, type ContentWriter, loss, type Render,
} from './html-attributes.ts'
import { admitsSvgDataSource, checkOutput, serializeOutput } from './html-extension-output.ts'
import { captionLine, line, NO_CLASSES, rawLine, tag, writeBlocks, writeBody } from './html-block-core.ts'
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
  if (rendered !== null) {
    if (r.coreExtension !== node) line(r, level, rendered)
    else if (rendered !== '') rawLine(r, rendered)
    return
  }
  reportFallback(r, node)
  // C2-X-035: the attributes of the node go on a div around its fallback.
  function* writeFallback(): BlockWriter {
    if (!carriesAttributes(r, node)) return yield* writeBlocks(r, node.fallback, level)
    line(r, level, `<div${attributes(r, node, { block: true })}>`)
    yield* writeBody(r, node.fallback, level + 1)
    line(r, level, '</div>')
  }
  const restoreRefs = r.failedExtension === node ? unresolveFallback(node) : undefined
  try { yield* writeFallback() } finally { restoreRefs?.() }
}

/** Hosts whose renderer read a depth that can still change. */
const READ_DEPTH = new WeakSet<ExtensionRenderHost>()

function rendererHost(r: Render, blockDepth: number, captioned: boolean, block: boolean): ExtensionRenderHost {
  const directive = r.directiveBody
  const provisional = block && directive !== undefined && directive.indent !== '' ? directive : undefined
  const host: ExtensionRenderHost = {
    blocks: (nodes, depth) => ({ type: 'content', nodes, block: true, ...(depth === undefined ? {} : { depth }) }),
    inlines: (nodes) => ({ type: 'content', nodes, block: false }),
    plainText: (nodes) => plainText(nodes.filter(isInlineNode)),
    attributes: (node, options) => attributePairs(r, node, { ...options, origin: rendererOrigin(node) }),
    nextId: (prefix, writtenSuffixes) => publicId(r, prefix, writtenSuffixes),
    labels: r.settings.labels,
    profile: r.settings.profile,
    mode: r.settings.mode,
    urlPolicy: r.settings.urlPolicy,
    sourceLines: r.settings.sourceLines,
    get blockDepth() {
      if (provisional) {
        provisional.depthRead = true
        READ_DEPTH.add(host)
      }
      return blockDepth
    },
    captioned,
  }
  if (provisional) deferIndent(host, provisional.indent, blockDepth)
  deferGroupIds(host, (prefix, suffixes) => {
    // Count the request for public nextId immediately. The standard scheme's
    // own ordinal is assigned only where the controls are written (C2-X-048).
    r.extensionIds++
    const later = deferredOutput(r)
    const allocate = (): string => nextExtensionId(r, prefix, suffixes, true)
    if (!later) return allocate()
    return prefix + '-' + later.add(() => allocate().slice(prefix.length + 1))
  })
  return host
}

function isInlineNode(node: Node): node is Inline {
  return NODE_TABLE.INLINES.includes(node.type)
}

function reserve(used: Render['usedIds'], set: Set<string>, value: string): void {
  if (set.has(value)) return
  set.add(value)
  used.log.push([set, value])
}

function useId(used: Render['usedIds'], id: string): void {
  reserve(used, used.ids, id)
  for (let at = id.indexOf('-'); at >= 0; at = id.indexOf('-', at + 1)) reserve(used, used.prefixes, id.slice(0, at))
}

// A canceled directive body keeps the ids its renderers already received.
function publicId(r: Render, prefix: string, suffixes?: readonly string[]): string {
  const request = JSON.stringify([prefix, suffixes])
  const id = r.bodyReplay?.takeId(request) ?? nextExtensionId(r, prefix, suffixes)
  r.directiveBody?.ids.push([request, id])
  return id
}

/** C2-X-044: a generated id is neither an id in use nor the start of one followed by `-`. */
function nextExtensionId(r: Render, prefix: string, writtenSuffixes?: readonly string[], group = false): string {
  let number = group ? r.groupIds?.get(prefix) ?? 0 : r.extensionIds
  let candidate = ''
  do { candidate = `${prefix}-${++number}` }
  while (writtenSuffixes === undefined
    ? r.usedIds.ids.has(candidate) || r.usedIds.prefixes.has(candidate)
    // The bare name can be a radio group, so the public ids and the schemes share it.
    : r.usedIds.generated.has(candidate) || writtenSuffixes.some((suffix) => r.usedIds.ids.has(`${candidate}${suffix}`)))
  if (group) r.groupIds = new Map(r.groupIds).set(prefix, number)
  else r.extensionIds = number
  useId(r.usedIds, candidate)
  reserve(r.usedIds, r.usedIds.generated, candidate)
  for (const suffix of writtenSuffixes ?? []) useId(r.usedIds, `${candidate}${suffix}`)
  return group ? prefix + '-' + generatedValue(r.settings, String(number)) : candidate
}

export function authoredIds(document: DocumentNode): Render['usedIds'] {
  const used: Render['usedIds'] = { ids: new Set(), prefixes: new Set(), generated: new Set(), log: [] }
  walkPlaces(document, ({ node }) => {
    if (node.attrs?.id !== undefined && attributesAct(node)) useId(used, node.attrs.id)
    if (node.type === 'heading' && node.generatedId !== undefined) useId(used, node.generatedId)
  })
  return used
}

/** The state of a render that a failed renderer call puts back (C2-X-050). */
/** The documents whose render wrote raw HTML, which a diff keeps even where it is blank. */
export const RAW_WRITTEN = new WeakSet<DocumentNode>()

interface RenderCheckpoint {
  raw: boolean
  groups: Render['groupIds']
  out: string
  count: number
  bidi: boolean
  rawEscaped: boolean
  extensionIds: number
  derived: Render['derived']
  idCount: number
  lossCount: number
  nodeCount: number
  noteRefs: number
  bodyIds: number
  bodyOutcomes: number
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
  return { raw: RAW_WRITTEN.has(r.document),
    out: r.out, count: r.count, bidi: r.bidi, rawEscaped: r.rawEscaped, extensionIds: r.extensionIds, derived: { ...r.derived },
    groups: r.groupIds,
    noteRefs: r.noteRefs.position,
    bodyIds: r.directiveBody?.ids.length ?? 0, bodyOutcomes: r.directiveBody?.outcomes.length ?? 0,
    noteCount: r.noteBodies?.length ?? 0, idCount: r.usedIds.log.length,
    lossCount: r.losses.entries.length, nodeCount: r.losses.nodes.length,
    linkDepth: r.linkDepth, linkSnippet: r.linkSnippet, linkNotes: r.linkNotes.slice(), abbrDepth: r.abbrDepth,
    backlinkHost: r.backlinkHost, backlinks: r.backlinks, longDescriptions: r.longDescriptions.slice() }
}

function restore(r: Render, before: RenderCheckpoint): void {
  if (!before.raw) RAW_WRITTEN.delete(r.document)
  r.out = before.out
  r.count = before.count
  r.bidi = before.bidi
  r.rawEscaped = before.rawEscaped
  if (before.groups) r.groupIds = before.groups
  else delete r.groupIds
  r.extensionIds = before.extensionIds
  Object.assign(r.derived, before.derived)
  for (const [set, value] of r.usedIds.log.splice(before.idCount)) set.delete(value)
  r.losses.entries.length = before.lossCount
  r.losses.nodes.length = before.nodeCount
  r.linkDepth = before.linkDepth
  r.linkSnippet = before.linkSnippet
  r.linkNotes = before.linkNotes
  r.noteRefs.rollback(before.noteRefs)
  if (r.directiveBody) {
    r.directiveBody.ids.length = before.bodyIds
    r.directiveBody.outcomes.length = before.bodyOutcomes
  }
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
function discardNoteRefs(r: Render, root: BlockExtensionNode | InlineExtensionNode): boolean {
  if (!r.resolution.notes.length) return false
  let discarded = false
  const pending: Node[] = [root]
  for (const node of pending) {
    if (node.type === 'footnote') continue
    const origin = rendererOrigin(node)
    if ((origin.type === 'footnote_ref' || origin.type === 'inline_footnote') && r.resolution.refIds.has(origin)) {
      r.noteRefs.discard(origin)
      discarded = true
    }
    // C2-X-082: the host writes a claimed caption outside its own renderer.
    // An enclosing renderer failure discards that host output too.
    const fence = captionedFence(node)
    if (node !== root && fence) pending.push(fence.caption)
    forEachSlot(node, (children, step) => {
      if (step !== 'fallback') for (const child of children) pending.push(child)
    }, undefined, r.document.extensions)
  }
  return discarded
}

// Another depth may let the renderer succeed, unless its failure is what removed a reference.
function recordFailure(r: Render, node: InlineExtensionNode | BlockExtensionNode, discarded: boolean, detail: string,
  host: ExtensionRenderHost | undefined): void {
  const final = discarded || !(host && READ_DEPTH.has(host))
  r.directiveBody?.outcomes.push([rendererOrigin(node), final ? detail : undefined])
}

export function rendererChannel(r: Render, node: InlineExtensionNode | BlockExtensionNode): ExtensionRenderer['render'] {
  if (node.type === 'inline_extension' && !node.name.includes('.')) return undefined
  const renderer = r.settings.renderers[node.name]
  if (!renderer || renderer.version !== node.version) return undefined
  return r.settings.mode === 'static' ? renderer.buildTime : renderer.render
}

/**
 * The output of the renderer of `node` for the mode of the render, or null where none matches its name and version or
 * the renderer fails; a failure undoes what the call wrote and is reported as a loss on `claimed` or `node`.
 */
export function* callRenderer(r: Render, node: BlockExtensionNode | InlineExtensionNode, level = 0,
  claimed?: BlockExtensionNode): ContentWriter<string | null> {
  const channel = rendererChannel(r, node)
  const renderer = r.settings.renderers[node.name]
  if (!renderer || !channel) return null
  const before = checkpoint(r)
  const leave = enterRenderer(r, rendererOrigin(node), level, claimed !== undefined)
  const returned = r.extensions.call(claimed ?? node)
  let host: ExtensionRenderHost | undefined
  try {
    const known = r.bodyReplay?.takeFailure(rendererOrigin(node))
    if (known !== undefined) throw new Error(known)
    host = rendererHost(r, level, claimed !== undefined, node.type === 'block_extension')
    let core = false
    reportWith(host, (at, message) => {
      core = true
      loss(r, at, 'extension-fallback-rendered', message)
    })
    const read = rendererView(node)
    const output = channel(read, host)
    checkOutput(output, renderer.trustedRaw === true)
    const html = yield* serializeOutput(r, output, { origin: claimed ?? node, svgDataSource: admitsSvgDataSource(renderer) })
    r.directiveBody?.outcomes.push([rendererOrigin(node), undefined])
    returned(read)
    if (core) r.coreExtension = node
    return html
  } catch (error) {
    restore(r, before)
    returned(null)
    const detail = error instanceof Error ? error.message : String(error)
    // C2-X-050: resolution visited the slots, so the fallback is written unresolved.
    const message = `the extension ${node.name} renderer failed: ${detail}; its fallback is written unresolved`
    loss(r, claimed ?? node, 'extension-renderer-failed', message)
    recordFailure(r, node, discardNoteRefs(r, node), detail, host)
    r.failedExtension = claimed ?? node
    return null
  } finally {
    leave()
  }
}
