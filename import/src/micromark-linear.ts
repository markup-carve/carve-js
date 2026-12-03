import { compile, parse, postprocess, preprocess } from 'micromark'
import type { Chunk, Create, Event, Options, ParseContext, Token, TokenizeContext } from 'micromark-util-types'
import { parenTitles } from './paren-titles.ts'
import { lazyHtml } from './lazy-html.ts'

/**
 * micromark 4.0.3 merges adjacent `data` events in its text resolver with one mid-list `splice` per run, so a line of
 * failed links (`[a](x ` repeated) took quadratic time. Once the last chunk is consumed the runs are merged here in one
 * pass, exactly as that resolver would; it then finds nothing to splice. Wrapping the parser reaches whichever micromark
 * copy is loaded, which a module patch would not (carve-js#5936).
 */
export function parseLinear(options?: Options, compactData = true): ParseContext {
  const parser = parse({ ...options, extensions: [...options?.extensions ?? [], parenTitles(), lazyHtml()] })
  boundAttentionResolution(parser)
  if (compactData) {
    parser.text = linearCreate(parser.text)
    parser.string = linearCreate(parser.string)
  }
  return parser
}

/** A balanced top-level run has no attention marker that can pair with a later run. */
function trackAttention(token: Token, context: TokenizeContext, open: Token[]): boolean {
  if (token.end.offset - token.start.offset !== 1 || token._open && token._close) return false
  const marker = context.sliceSerialize(token).charCodeAt(0)
  if (token._close) {
    const previous = open.pop()
    return previous !== undefined && context.sliceSerialize(previous).charCodeAt(0) === marker
  }
  if (token._open) open.push(token)
  return true
}

function attentionSegments(events: Event[], context: TokenizeContext): Event[][] | undefined {
  const segments: Event[][] = []
  const open: Token[] = []
  for (const [kind, token] of events) {
    if (kind === 'exit' && token.type === 'attentionSequence' && !trackAttention(token, context, open)) return undefined
  }
  const unmatched = new Set(open)
  open.length = 0
  let depth = 0
  let start = 0
  for (let at = 0; at < events.length; at++) {
    const [kind, token] = events[at]!
    depth += kind === 'enter' ? 1 : -1
    if (kind === 'exit' && token.type === 'attentionSequence' && !unmatched.has(token)) {
      trackAttention(token, context, open)
    }
    if (depth === 0 && open.length === 0 && at + 1 - start >= 256) {
      segments.push(events.slice(start, at + 1))
      start = at + 1
    }
  }
  if (segments.length === 0) return undefined
  segments.push(events.slice(start))
  return segments
}

/** micromark's attention resolver splices its whole array once per span, even for independent spans. */
function boundAttentionResolution(parser: ParseContext): void {
  const attention = parser.constructs.insideSpan.null?.find(construct => Reflect.get(construct, 'name') === 'attention')
  const original = attention?.resolveAll
  if (attention === undefined || original === undefined) return
  const bounded: typeof original = (events, context) => {
    const segments = events.length >= 512 ? attentionSegments(events, context) : undefined
    if (segments === undefined) return original(events, context)
    const resolved: Event[] = []
    for (const segment of segments) {
      const current = original(segment, context)
      for (const event of current) resolved.push(event)
    }
    events.length = 0
    for (const event of resolved) events.push(event)
    return events
  }
  const localize = <T extends typeof attention | typeof attention[] | undefined>(entry: T): T => {
    if (Array.isArray(entry)) {
      return entry.map(construct => construct.resolveAll === original ? { ...construct, resolveAll: bounded } : construct) as T
    }
    return entry?.resolveAll === original ? { ...entry, resolveAll: bounded } : entry
  }
  parser.constructs.text[42] = localize(parser.constructs.text[42])
  parser.constructs.text[95] = localize(parser.constructs.text[95])
  parser.constructs.insideSpan.null = localize(parser.constructs.insideSpan.null)
}

export function micromarkLinear(value: string, options?: Options): string {
  return compile(options)(postprocess(parseLinear(options).document().write(preprocess()(value, undefined, true))))
}

function linearCreate(create: Create): Create {
  return from => {
    const context = create(from)
    const write = context.write
    let written = 0
    let size = 0
    context.write = (slice: Chunk[]) => {
      written += slice.length
      for (const chunk of slice) if (typeof chunk === 'string') size += chunk.length
      if (slice.at(-1) !== null || size < MERGE_MIN_SIZE) return write(slice)
      write(slice.slice(0, -1))
      compactOnceConsumed(context, () => written)
      return write([null])
    }
    return context
  }
}

/** Between the last consume and the resolvers no attempt is pending, so merging cannot move an index one restores. */
function compactOnceConsumed(context: TokenizeContext, written: () => number): void {
  let events = context.events
  let merged = false
  Object.defineProperty(context, 'events', {
    configurable: true,
    enumerable: true,
    get(): Event[] {
      if (merged || context.previous !== null || context.now()._index !== written()) return events
      mergeDataRuns(events)
      merged = true
      return events
    },
    set(value: Event[]) { events = value },
  })
}

/** Below this many characters micromark's own merge stays cheap, and the accessor would cost more than it saves. */
const MERGE_MIN_SIZE = 8192

function mergeDataRuns(events: Event[]): void {
  let kept = 0
  let index = 0
  while (index < events.length) {
    let end = index
    while (end < events.length && events[end]![1].type === 'data') end++
    if (end - index > 2) {
      events[index]![1].end = events[end - 1]![1].end
      events[kept++] = events[index]!
      events[kept++] = events[index + 1]!
      index = end
      continue
    }
    if (end === index) end++
    while (index < end) events[kept++] = events[index++]!
  }
  events.length = kept
}
