#!/usr/bin/env node
/** The JSON adapter for the specification's streaming conformance runner. */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { createStreamingSession, createStreamingSyntaxBenchmark, type StreamingOptions,
  type StreamingSnapshot } from '../src/streaming-session.ts'
import { parse, parseTree, render, renderBlockFragments } from '../src/api.ts'
import { treeFingerprint } from '../src/tree-patch.ts'
import { detailsExtension, spoilerBlockExtension, spoilerExtension, tabsExtensions, tabsRenderer,
  standardTabsRenderer, wikiExtension } from '../src/index.ts'
import { imgFence, imgFenceExtensions } from '../extensions/blocks/img-fence.ts'
import { chart, mermaid } from '../src/extensions/standard/fenced-render.ts'
import { mathBlock } from '../src/extensions/standard/math-block.ts'
import { codeGroup } from '../src/extensions/standard/code-group.ts'
import { listTable } from '../extensions/blocks/list-table.ts'
import { spoiler } from '../extensions/blocks/spoiler.ts'
import { details } from '../extensions/blocks/details.ts'
import { colorSwatchExtension, colorSwatchRenderer } from '../extensions/inline/color-swatch.ts'
import { citations } from '../src/extensions/citations.ts'
import { glossary, termExtension } from '../src/extensions/glossary.ts'
import { index, indexTermExtension } from '../src/extensions/index-terms.ts'
import { wikilinks } from '../extensions/inline/wikilinks.ts'

type Plan = number[] | { kind: 'text', lengths: number[] }
interface Request {
  id: string
  bytes: string
  options: Record<string, unknown>
  files: Record<string, string | { text?: string, bytes?: string, error?: string }>
  plans: Plan[]
}
interface Digest { tree: string, html: string, changed: readonly number[] }
interface Full extends Digest { blocks: string[] }

const hash = (value: string): string => `sha256:${createHash('sha256').update(value).digest('hex')}`
const citationStandard = citations()
const bundles = [imgFence(), mermaid(), codeGroup(), listTable(), mathBlock(), chart(), spoiler(), details(), wikilinks()]
const standardRenderers = { ...Object.assign({}, ...bundles.map(bundle => bundle.renderers)),
  ...glossary().renderers, ...index().renderers, 'carve.colorSwatch': colorSwatchRenderer, ...citationStandard.renderers } as Record<string, unknown>

function namedExtensions(names: readonly string[]): StreamingOptions['extensions'] {
  return [
    ...(names.includes('carve.tabs') ? tabsExtensions : []),
    ...(names.includes('carve.wiki') ? [wikiExtension] : []),
    ...(names.includes('carve.cite') ? citationStandard.extensions : []),
    ...(names.includes('carve.term') ? [termExtension] : []),
    ...(names.includes('carve.indexTerm') ? [indexTermExtension] : []),
    ...(names.includes('carve.imgFence.img') ? imgFenceExtensions : []),
    ...(names.includes('carve.fencedRender.mermaid') ? mermaid().extensions : []),
    ...(names.includes('carve.codeGroup') ? codeGroup().extensions : []),
    ...(names.includes('carve.listTable') ? listTable().extensions : []),
    ...(names.includes('carve.mathBlock') ? mathBlock().extensions : []),
    ...(names.includes('carve.fencedRender.chart') ? chart().extensions : []),
    ...(names.includes('carve.details') ? [detailsExtension] : []),
    ...(names.includes('carve.spoiler') ? [spoilerExtension] : []),
    ...(names.includes('carve.spoilerBlock') ? [spoilerBlockExtension] : []),
    ...(names.includes('carve.colorSwatch') ? [colorSwatchExtension] : []),
  ]
}

function rendererValues(values: Record<string, unknown>): StreamingOptions['renderers'] {
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    const configured = value as { standard?: { mode?: 'aria' } }
    out[name] = name === 'carve.tabs' && configured?.standard
      ? standardTabsRenderer(configured.standard)
      : value === 'standard' ? name === 'carve.tabs' ? tabsRenderer : standardRenderers[name] : value
  }
  return out as StreamingOptions['renderers']
}

function virtualResolver(files: Request['files']): (request: { path: string }) => object {
  return ({ path }) => {
    const file = files[path]
    if (file === undefined) return { error: 'not-found' }
    if (typeof file === 'string') return { text: file, id: path }
    if (file.error !== undefined) return { error: file.error }
    if (file.text !== undefined) return { text: file.text, id: path }
    return { text: Buffer.from((file.bytes ?? '').replaceAll(' ', ''), 'hex'), id: path }
  }
}

function materialize(request: Request): StreamingOptions {
  const raw = request.options
  const options = { ...raw } as Record<string, unknown>
  const names = raw.extensions as string[] | undefined
  if (names !== undefined) options.extensions = namedExtensions(names)
  if (raw.renderers !== undefined) options.renderers = rendererValues(raw.renderers as Record<string, unknown>)
  if ((raw.renderers as Record<string, unknown> | undefined)?.['carve.cite'] === 'standard') {
    options.renderers = { ...citationStandard.renderers, ...options.renderers as object }
  }
  if (Object.keys(request.files).length > 0) {
    options.includes = { resolver: virtualResolver(request.files), ...raw.includes as object | undefined }
  }
  if (raw.codeBlockRenderer !== undefined) {
    const { syntax, result } = raw.codeBlockRenderer as { syntax?: string, result: unknown }
    options.codeBlockRenderer = (node: { syntax?: string }, defaultHtml: string): unknown => {
      if (syntax !== undefined && node.syntax !== syntax) return undefined
      if (typeof result !== 'string') return result === null ? undefined : result
      return result.replace(/\{default\}|\{syntax\}/g, field => field === '{default}' ? defaultHtml : node.syntax ?? '')
    }
  }
  return options as StreamingOptions
}

function parseOptions(options: StreamingOptions): StreamingOptions {
  return { ...(options.extensions === undefined ? {} : { extensions: options.extensions }),
    ...(options.includes === undefined ? {} : { includes: options.includes }),
    ...(options.headingIds === undefined ? {} : { headingIds: options.headingIds }) }
}

function digest(snapshot: StreamingSnapshot): Digest {
  return { tree: treeFingerprint(snapshot.tree), html: hash(snapshot.html), changed: snapshot.changed }
}

function full(bytes: Uint8Array, options: StreamingOptions): Full {
  const tree = parse(bytes, parseOptions(options))
  const html = render(bytes, options)
  const fragments = renderBlockFragments(tree, options)
  const blocks = tree.children.map((child, index) => hash(JSON.stringify([child, fragments[index]])))
  return { tree: treeFingerprint(tree), html: hash(html), changed: [], blocks }
}

function chunksOf(bytes: Uint8Array, plan: Plan): (Uint8Array | string)[] {
  const lengths = Array.isArray(plan) ? plan : plan.lengths
  const isText = !Array.isArray(plan) && plan.kind === 'text'
  let at = 0
  return lengths.map(length => {
    const chunk = bytes.slice(at, at + length)
    at += length
    return isText ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(chunk) : chunk
  })
}

function joinedPrefix(prefix: Uint8Array, appended: Uint8Array): Uint8Array {
  const joined = new Uint8Array(prefix.length + appended.length)
  joined.set(prefix)
  joined.set(appended, prefix.length)
  return joined
}

function scenario(bytes: Uint8Array, plan: Plan, options: StreamingOptions, fullAt: (prefix: Uint8Array) => Full): object {
  const session = createStreamingSession(options)
  const initial = session.snapshot()
  const emptyFull = fullAt(new Uint8Array(0))
  const steps: object[] = []
  const retained: { append: StreamingSnapshot, snapshot: StreamingSnapshot }[] = []
  let prefix: Uint8Array = new Uint8Array(0)
  for (const chunk of chunksOf(bytes, plan)) {
    const appended = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
    prefix = joinedPrefix(prefix, appended)
    const append = session.append(chunk)
    const snapshot = session.snapshot()
    retained.push({ append, snapshot })
    steps.push({ append: digest(append), snapshot: digest(snapshot), full: fullAt(prefix) })
  }
  const retainedDigests = (): object[] => retained.map(entry => ({ append: digest(entry.append), snapshot: digest(entry.snapshot) }))
  const beforeFinish = retainedDigests()
  const finish = digest(session.finish())
  const finishAgain = digest(session.finish())
  const afterFinishSnapshot = digest(session.snapshot())
  let afterFinishError = ''
  try { session.append('') } catch (error) {
    const option = (error as { option?: string }).option
    afterFinishError = `${(error as Error).name}:${option ?? ''}`
  }
  return { emptyFull, initial: digest(initial), steps, retained: beforeFinish, finish, finishAgain,
    afterFinishSnapshot, initialAfterFinish: digest(initial), retainedAfterFinish: retainedDigests(), afterFinishError }
}

function median(values: number[]): number {
  return values.sort((left, right) => left - right)[Math.floor(values.length / 2)]!
}

function benchmark(request: { bytes: string, chunkBytes: number, rounds: number }): object {
  const bytes = Buffer.from(request.bytes, 'hex')
  const stream: number[] = []
  const fresh: number[] = []
  for (let round = 0; round < request.rounds; round++) {
    const streamRun = (): number => {
      const parser = createStreamingSyntaxBenchmark()
      for (let at = 0; at < bytes.length; at += request.chunkBytes) parser.append(bytes.slice(at, at + request.chunkBytes))
      return parser.milliseconds() * 1e6
    }
    const fullRun = (): number => {
      let elapsed = 0
      for (let at = request.chunkBytes; at <= bytes.length; at += request.chunkBytes) {
        const start = performance.now()
        parseTree(bytes.slice(0, at))
        elapsed += performance.now() - start
      }
      return elapsed * 1e6
    }
    if (round % 2 === 0) { stream.push(streamRun()); fresh.push(fullRun()) }
    else { fresh.push(fullRun()); stream.push(streamRun()) }
  }
  return { bytes: bytes.length, chunkBytes: request.chunkBytes, rounds: request.rounds,
    streamParseNs: median(stream), fullParseNs: median(fresh) }
}

const input = JSON.parse(readFileSync(0, 'utf8')) as Request & { kind?: string, chunkBytes?: number, rounds?: number }
const options = input.kind === 'parse-benchmark' ? null : materialize(input)
const bytes = input.kind === 'parse-benchmark' ? null : Buffer.from(input.bytes, 'hex')
const fullCache = new Map<number, Full>()
const fullAt = (prefix: Uint8Array): Full => {
  let result = fullCache.get(prefix.length)
  if (result === undefined) { result = full(prefix, options!); fullCache.set(prefix.length, result) }
  return result
}
const response = input.kind === 'parse-benchmark'
  ? benchmark(input as { bytes: string, chunkBytes: number, rounds: number })
  : { scenarios: input.plans.map(plan => scenario(bytes!, plan, options!, fullAt)) }
process.stdout.write(JSON.stringify(response))
