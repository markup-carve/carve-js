import { compile, parse, postprocess, preprocess } from 'micromark'
import type { Chunk, Create, Event, Options, ParseContext, TokenizeContext } from 'micromark-util-types'
import { parenTitles } from './paren-titles.ts'

/**
 * micromark 4.0.3 merges adjacent `data` events in its text resolver with one mid-list `splice` per run, so a line of
 * failed links (`[a](x ` repeated) took quadratic time. Once the last chunk is consumed the runs are merged here in one
 * pass, exactly as that resolver would; it then finds nothing to splice. Wrapping the parser reaches whichever micromark
 * copy is loaded, which a module patch would not (carve-js#5936).
 */
export function parseLinear(options?: Options, compactData = true): ParseContext {
  const parser = parse({ ...options, extensions: [...options?.extensions ?? [], parenTitles()] })
  if (compactData) {
    parser.text = linearCreate(parser.text)
    parser.string = linearCreate(parser.string)
  }
  return parser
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
