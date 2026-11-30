/**
 * cmark-gfm flanks for `*` and `_` beside `~`: its strikethrough extension registers `~` as a skip
 * character, so a delimiter run's neighbor is the first character past any `~`, and the subject edge
 * when only `~` lies between (carve#7058, the 0.1.17 test/markdown-underscore-strike.test.ts rows).
 * micromark classifies the `~` itself; this wraps its attention tokenizer and recomputes the flags
 * only for runs next to a `~`.
 */
import { attention } from 'micromark-core-commonmark'
import type { Code, Construct, Effects, Event, Extension, State, TokenizeContext } from 'micromark-util-types'

const TILDE = 126
type Kind = 1 | 2 | undefined

function kindOf(char: string | undefined): Kind {
  if (char === undefined || /^\s$/u.test(char)) return 1
  return /^[\p{P}\p{S}]$/u.test(char) ? 2 : undefined
}

function kindOfCode(code: Code): Kind {
  return code === null || code < 0 ? 1 : kindOf(String.fromCodePoint(code))
}

/** The token among `events` that ends at `offset`, scanning back only past tokens that end later. */
function tokenEndingAt(events: readonly Event[], offset: number): Event | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const event = events[at]!
    if (event[0] !== 'exit') continue
    if (event[1].end.offset === offset) return event
    if (event[1].end.offset < offset) return undefined
  }
  return undefined
}

/** The flank class before `offset`, read past `~` through the tokens already written in this subject. */
function kindBefore(context: TokenizeContext, offset: number): Kind {
  let end = offset
  for (;;) {
    const event = tokenEndingAt(context.events, end)
    if (event === undefined) return 1
    const text = context.sliceSerialize(event[1]).replace(/~+$/u, '')
    if (text !== '') return kindOf([...text.slice(-2)].at(-1))
    if (event[1].start.offset >= end) return 1
    end = event[1].start.offset
  }
}

const skipTildes: Construct = { partial: true, tokenize: tokenizeSkipTildes }

let peeked: Kind

function tokenizeSkipTildes(effects: Effects, _ok: State, nok: State): State {
  return start
  function start(code: Code): State | undefined {
    effects.enter('carveTildePeek' as never)
    return inside(code)
  }
  function inside(code: Code): State | undefined {
    if (code === TILDE) {
      effects.consume(code)
      return inside
    }
    effects.exit('carveTildePeek' as never)
    peeked = kindOfCode(code)
    return nok(code)
  }
}

function flags(marker: Code, before: Kind, after: Kind): { open: boolean, close: boolean } {
  const open = !after || (after === 2 && before !== undefined)
  const close = !before || (before === 2 && after !== undefined)
  return marker === 42 ? { open, close }
    : { open: open && (before !== undefined || !close), close: close && (after !== undefined || !open) }
}

function tokenizeStrikeFlanks(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const context = this
  const previous = this.previous
  const start = this.now().offset
  let marker: Code = null
  const finish = (after: Kind): State => (code: Code) => {
    const token = context.events[context.events.length - 1]![1]
    const before = previous === TILDE ? kindBefore(context, start) : kindOfCode(previous)
    const result = flags(marker, before, after)
    token._open = result.open
    token._close = result.close
    return ok(code)
  }
  const done: State = (code: Code) => {
    if (code === TILDE) {
      const resume = (resumed: Code): State | undefined => finish(peeked)(resumed)
      return effects.check(skipTildes, resume, resume)(code)
    }
    return previous === TILDE ? finish(kindOfCode(code))(code) : ok(code)
  }
  return (code: Code) => {
    marker = code
    return attention.tokenize.call(context, effects, done, nok)(code)
  }
}

const strikeFlankAttention: Construct = { name: 'carveStrikeFlankAttention', tokenize: tokenizeStrikeFlanks,
  resolveAll: attention.resolveAll! }

/** Swap micromark's `*` and `_` attention for the cmark-gfm flank reading; GFM only. */
export function gfmStrikeFlanks(): Extension {
  return { disable: { null: ['attention'] }, text: { 42: strikeFlankAttention, 95: strikeFlankAttention } }
}
