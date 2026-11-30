/**
 * CommonMark 0.31 §6.3: a title in parentheses holds no unescaped `(`. micromark's title factory accepts one, so
 * `[a](b (c(d)))` became a link. This wraps the attempts the link-end and definition constructs make (the resource
 * and the definition title own the title) and fails the owning attempt, as the factory's own `nok` would, at the first
 * unescaped `(`. Each state call consumes exactly one code, so the escape state can be read off the code stream.
 */
import { definition, labelEnd } from 'micromark-core-commonmark'
import type { Code, Construct, ConstructRecord, Effects, Extension, State, TokenizeContext } from 'micromark-util-types'

const OPEN_PAREN = 40
const CLOSE_PAREN = 41
const BACKSLASH = 92

type Attemptable = Construct | Construct[] | ConstructRecord

interface Guard { proxy: Effects, wrapped: WeakMap<Construct, Construct> }

/** One guard per tokenizer: micromark hands every construct the same effects object. */
const guards = new WeakMap<Effects, Guard>()

function guardFor(effects: Effects): Guard {
  let guard = guards.get(effects)
  if (guard === undefined) {
    const wrapped = new WeakMap<Construct, Construct>()
    const wrap = (constructs: Attemptable): Attemptable => guardedConstructs(constructs, wrapped)
    guard = { wrapped, proxy: { ...effects,
      attempt: (constructs, ok, nok) => effects.attempt(wrap(constructs), ok, nok),
      check: (constructs, ok, nok) => effects.check(wrap(constructs), ok, nok),
      interrupt: (constructs, ok, nok) => effects.interrupt(wrap(constructs), ok, nok) } }
    guards.set(effects, guard)
  }
  return guard
}

function guardedConstructs(constructs: Attemptable, wrapped: WeakMap<Construct, Construct>): Attemptable {
  if (Array.isArray(constructs)) return constructs.map(construct => guardedConstruct(construct, wrapped))
  return 'tokenize' in constructs ? guardedConstruct(constructs as Construct, wrapped) : constructs
}

function guardedConstruct(construct: Construct, wrapped: WeakMap<Construct, Construct>): Construct {
  let guarded = wrapped.get(construct)
  if (guarded === undefined) {
    guarded = { ...construct, tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      return guardedTokenize(construct, this, effects, ok, nok)
    } }
    wrapped.set(construct, guarded)
  }
  return guarded
}

function opensTitle(context: TokenizeContext): boolean {
  const type = context.events.at(-1)?.[1].type
  return type === 'resourceTitleMarker' || type === 'definitionTitleMarker'
}

function guardedTokenize(construct: Construct, context: TokenizeContext, effects: Effects, ok: State,
  nok: State): State {
  let done = false
  let open = false
  let escaped = false
  const finish = (next: State): State => (code: Code) => {
    done = true
    return next(code)
  }
  const fail = finish(nok)
  let current = construct.tokenize.call(context, effects, finish(ok), fail)
  const step: State = (code: Code) => {
    if (open) {
      if (code === OPEN_PAREN && !escaped) return fail(code)
      if (code === CLOSE_PAREN && !escaped) open = false
      escaped = code === BACKSLASH && !escaped
    }
    const next = current(code)
    if (next === undefined || done) return next
    if (code === OPEN_PAREN && !open && opensTitle(context)) {
      open = true
      escaped = false
    }
    current = next
    return step
  }
  return step
}

function topLevel(construct: Construct, name: string): Construct {
  return { ...construct, name, tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    return construct.tokenize.call(this, guardFor(effects).proxy, ok, nok)
  } }
}

const parenTitleLabelEnd = topLevel(labelEnd, 'carveParenTitleLabelEnd')
const parenTitleDefinition = topLevel(definition, 'carveParenTitleDefinition')

/** Swap micromark's link-end and definition constructs for ones that refuse `(` inside a parenthesized title. */
export function parenTitles(): Extension {
  return { disable: { null: ['labelEnd', 'definition'] }, text: { 93: parenTitleLabelEnd },
    contentInitial: { 91: parenTitleDefinition } }
}
