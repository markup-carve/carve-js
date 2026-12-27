// A placement directive can precede the last renderer that decides which notes survive.
import type { Findings } from './diagnostics.ts'
import type { DirectiveNode, Node } from './ast.ts'
import type { Render } from './html-attributes.ts'
import type { NoteWriter } from './html-notes.ts'
import type { RenderedPosition } from './rendered-extensions.ts'

export interface DirectiveContent { html: string, title?: string }
export interface PendingPart { html: string, losses: SegmentLosses, rawEscaped: boolean }

// Keep indentation on generated lines, even when a nested buffer contributes
// to the same output. Literal lines of code and raw HTML carry no marker.
export class DirectiveBody {
  /** The step to add at the current depth, empty inside content with a depth of its own. */
  indent: string
  depthRead = false
  readonly ids: [request: string, id: string][] = []
  /** Renderer calls in order of completion, with the message of a failure that the final depth cannot change. */
  readonly outcomes: [node: Node, failure: string | undefined][] = []

  constructor(indent: string) { this.indent = indent }
}

/** Repeats the ids and failures of the first pass over a directive body. */
export class BodyReplay {
  private readonly ids = new Map<string, string[]>()
  private readonly failures = new Map<Node, (string | undefined)[]>()

  constructor(first: DirectiveBody) {
    for (const [request, id] of first.ids) queue(this.ids, request, id)
    for (const [node, failure] of first.outcomes) queue(this.failures, node, failure)
  }

  takeId(request: string): string | undefined { return this.ids.get(request)?.shift() }
  takeFailure(node: Node): string | undefined { return this.failures.get(node)?.shift() }
}

function queue<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

export interface NotePlacement {
  node: DirectiveNode
  level: number
  offset: number
  lossStart: number
  positions?: [number, number][]
  deferred: DeferredOutput
  body: PendingPart
  title?: PendingPart
  notes: NoteWriter
  canceled: boolean
  /** Where what the renderers returned for the body starts and ends. */
  returned?: [from: RenderedPosition, to: RenderedPosition]
  replay?: DirectiveBody
}

/** Where values that depend on the final output order wait, or undefined where the output is final. */
export function deferredOutput(r: Pick<Render, 'notePlacement' | 'noteOutput'>): DeferredOutput | undefined {
  return r.notePlacement?.deferred ?? r.noteOutput
}

// A segment may move before a sibling after the writer has already
// collected its diagnostics. Keep node and entry positions together.
export class SegmentLosses {
  private readonly saved: Findings
  private readonly target: Findings
  private readonly start: number
  private at = 0

  constructor(target: Findings, start: number) {
    this.target = target
    this.start = start
    this.saved = { entries: target.entries.splice(start), nodes: target.nodes.splice(start) }
  }

  emit(until = Infinity): void {
    while (this.at < this.saved.entries.length && this.start + this.at < until) {
      const entry = this.saved.entries[this.at]
      if (entry) {
        this.target.entries.push(entry)
        this.target.nodes.push(this.saved.nodes[this.at] ?? null)
      }
      this.at++
    }
  }
}

export function outputKey(): string {
  return '9' + (globalThis.crypto?.getRandomValues?.(new Uint32Array(4)) ??
    Uint32Array.from({ length: 4 }, () => Math.random() * 2 ** 32)).join('')
}

// Keep deferred blocks and code calls private to the writer. Shared fragments
// reuse each result, so the host sees each callback exactly once (C2-H-206).
export class DeferredOutput {
  private readonly prefix = outputKey()
  private readonly calls: { run: () => string, lossOffset: number }[] = []
  private readonly results = new Map<number, string>()
  private readonly losses: Findings

  constructor(losses: Findings) {
    this.losses = losses
  }

  add(run: () => string): string {
    const index = this.calls.push({ run, lossOffset: this.losses.entries.length }) - 1
    return this.prefix + String(index).padStart(10, '0')
  }

  fill(html: string, losses?: SegmentLosses): string {
    const parts = html.split(this.prefix)
    let out = parts.shift() ?? ''
    for (const part of parts) {
      const index = Number(part.slice(0, 10))
      const call = this.calls[index]
      if (!call) { out += this.prefix + part; continue }
      losses?.emit(call.lossOffset)
      const value = this.results.get(index) ?? call.run()
      this.results.set(index, value)
      out += value + part.slice(10)
    }
    losses?.emit()
    return out
  }
}
