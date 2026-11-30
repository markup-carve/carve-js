/**
 * carve#7038: cmark-gfm ends a URL or www autolink literal at whitespace or `<` and then trims only `?!.,:*_~'"`, an
 * entity-like `&name;`, a `;` and unbalanced `)` (GFM 6.9); `]` is a path character. micromark also ends one before a
 * `]` followed by `(`, `[` or the end, so `https://e.com/[x](y)` linked only `https://e.com/[x`. A literal never
 * starts after an unbalanced `[` in either parser, so the `]` it ends at is no link-text closer: this construct takes
 * the rest of the path from there, and its resolver joins it to the literal.
 */
import type { Code, Construct, Effects, Event, Extension, Resolver, State, TokenizeContext } from 'micromark-util-types'

const TAIL = 'carveAutolinkTail'
const CLOSING_BRACKET = 93
const EXTENDED: ReadonlySet<string> = new Set(['literalAutolinkHttp', 'literalAutolinkWww'])

function ends(code: Code): boolean {
  return code === null || code < 0 || code === 32 || code === 60 || /^\s$/u.test(String.fromCodePoint(code))
}

function isTrailing(code: Code): boolean {
  // ! " ' ) * , . : ; ? _ ~
  return code === 33 || code === 34 || code === 39 || code === 41 || code === 42 || code === 44 || code === 46 ||
    code === 58 || code === 59 || code === 63 || code === 95 || code === 126
}

function isAsciiAlpha(code: Code): boolean {
  return code !== null && ((code >= 65 && code <= 90) || (code >= 97 && code <= 122))
}

/**
 * The trailing marks from here run to the end of the URL, so they are not part of it. cmark-gfm trims from the end, and
 * a `)` only while the URL up to it holds more `)` than `(`; `opened` and `closed` count the URL before here.
 */
function trailConstruct(opened: number, closed: number): Construct {
  function tokenizeTrail(effects: Effects, ok: State, nok: State): State {
    let closers = closed
    return trail
    function trail(code: Code): State | undefined {
      if (code === 41 && ++closers <= opened) return nok(code)
      if (isTrailing(code)) { effects.consume(code); return trail }
      if (code === 38) { effects.consume(code); return entityStart }
      return ends(code) ? ok(code) : nok(code)
    }
    function entityStart(code: Code): State | undefined {
      if (!isAsciiAlpha(code)) return nok(code)
      effects.consume(code)
      return entity
    }
    function entity(code: Code): State | undefined {
      if (code === 59) { effects.consume(code); return trail }
      if (!isAsciiAlpha(code)) return nok(code)
      effects.consume(code)
      return entity
    }
  }
  return { partial: true, tokenize: tokenizeTrail }
}

function literalEndingHere(context: TokenizeContext): Event | undefined {
  const last = context.events.at(-1)
  const inner = context.events.at(-2)
  if (last?.[0] !== 'exit' || last[1].type !== 'literalAutolink' || last[1].end.offset !== context.now().offset) return
  return inner !== undefined && EXTENDED.has(inner[1].type) ? last : undefined
}

function tokenizeTail(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const literal = literalEndingHere(this)
  let opened = 0
  let closed = 0
  if (literal !== undefined) {
    for (const char of this.sliceSerialize(literal[1])) {
      if (char === '(') opened++
      else if (char === ')') closed++
    }
  }
  return start
  function start(code: Code): State | undefined {
    if (literal === undefined || code !== CLOSING_BRACKET) return nok(code)
    effects.enter(TAIL as never)
    effects.consume(code)
    return inside
  }
  function inside(code: Code): State | undefined {
    if (code === 40) opened++
    if (isTrailing(code) || code === 38) return effects.check(trailConstruct(opened, closed), done, take)(code)
    if (ends(code)) return done(code)
    return take(code)
  }
  function take(code: Code): State | undefined {
    if (code === 41) closed++
    effects.consume(code)
    return inside
  }
  function done(code: Code): State | undefined {
    effects.exit(TAIL as never)
    return ok(code)
  }
}

/** Each tail lengthens the literal and its URL token in front of it. */
const resolveTails: Resolver = (events) => {
  let write = 0
  for (let read = 0; read < events.length; read++) {
    const event = events[read]!
    if ((event[1].type as string) === TAIL) {
      if (event[0] === 'exit') {
        for (let back = write - 1; back >= write - 2; back--) events[back]![1].end = { ...event[1].end }
      }
      continue
    }
    events[write++] = event
  }
  events.length = write
  return events
}

const autolinkTail: Construct = { name: 'carveAutolinkTail', tokenize: tokenizeTail, resolveAll: resolveTails }

/** GFM only: the path of a URL or www literal runs on past a `]`, as in cmark-gfm. */
export function gfmAutolinkTail(): Extension {
  return { text: { [CLOSING_BRACKET]: { ...autolinkTail, add: 'before' } } }
}
