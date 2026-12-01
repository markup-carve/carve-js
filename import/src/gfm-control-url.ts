import type { Code, Construct, Effects, Event, Extension, State, TokenizeContext } from 'micromark-util-types'

function hostControl(code: Code): boolean {
  return code !== null && (code >= 1 && code <= 8 || code >= 14 && code <= 31)
}

function end(code: Code): boolean {
  return code === null || code < 0 || code === 60 || /^\s$/u.test(String.fromCodePoint(code))
}

function trailing(code: Code): boolean {
  return code === 33 || code === 34 || code === 39 || code === 41 || code === 42 || code === 44 || code === 46 ||
    code === 58 || code === 59 || code === 63 || code === 95 || code === 126
}

function unbalancedLabel(events: readonly Event[]): boolean {
  for (let at = events.length - 1; at >= 0; at--) {
    const token = events[at]![1]
    if ((token.type === 'labelLink' || token.type === 'labelImage') && !Reflect.get(token, '_balanced')) return true
    if (Reflect.get(token, '_gfmAutolinkLiteralWalkedInto')) break
  }
  if (events.length > 0) Reflect.set(events[events.length - 1]![1], '_gfmAutolinkLiteralWalkedInto', true)
  return false
}

function trail(opened: number, closed: number): Construct {
  function tokenize(effects: Effects, ok: State, nok: State): State {
    let closers = closed
    return inside
    function inside(code: Code): State | undefined {
      if (code === 41 && ++closers <= opened) return nok(code)
      if (code === 38) { effects.consume(code); return entityStart }
      if (trailing(code)) { effects.consume(code); return inside }
      return end(code) ? ok(code) : nok(code)
    }
    function entityStart(code: Code): State | undefined {
      if (!asciiAlpha(code)) return nok(code)
      effects.consume(code)
      return entity
    }
    function entity(code: Code): State | undefined {
      if (code === 59) { effects.consume(code); return inside }
      if (!asciiAlpha(code)) return nok(code)
      effects.consume(code)
      return entity
    }
  }
  return { partial: true, tokenize }
}

function asciiAlpha(code: Code): boolean {
  return code !== null && (code >= 65 && code <= 90 || code >= 97 && code <= 122)
}

function hostBoundary(code: Code): boolean {
  if (code === null || code < 0) return true
  if (code === 45) return false
  if (code < 128) return code >= 33 && code <= 47 || code >= 58 && code <= 64 ||
    code >= 91 && code <= 96 || code >= 123 && code <= 126
  return /[\p{P}\p{S}\s]/u.test(String.fromCodePoint(code))
}

/** cmark-gfm accepts a control as the first host character of an HTTP literal. */
function tokenizeControlUrl(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const previous = this.previous
  const events = this.events
  let prefix = 'http://'
  let at = 0
  let opened = 0
  let closed = 0
  let inHost = true
  let dots = 0
  let lastUnderscore = false
  let previousUnderscore = false
  return start

  function start(code: Code): State | undefined {
    if (asciiAlpha(previous)) return nok(code)
    if (code !== 72 && code !== 104) return nok(code)
    effects.enter('literalAutolink')
    effects.enter('literalAutolinkHttp')
    effects.consume(code)
    at = 1
    return scheme
  }

  function scheme(code: Code): State | undefined {
    if (at === 4 && (code === 83 || code === 115)) { prefix = 'https://'; effects.consume(code); at++; return scheme }
    if (code === prefix.charCodeAt(at) || code === prefix.toUpperCase().charCodeAt(at)) {
      effects.consume(code)
      at++
      return at === prefix.length ? host : scheme
    }
    return nok(code)
  }

  function host(code: Code): State | undefined {
    if (!hostControl(code) || unbalancedLabel(events)) return nok(code)
    effects.consume(code)
    return path
  }

  function path(code: Code): State | undefined {
    if (end(code)) return finish(code)
    if (code === 40) opened++
    if (trailing(code) || code === 38) return effects.check(trail(opened, closed), finish, take)(code)
    return take(code)
  }

  function take(code: Code): State | undefined {
    if (code === 41) closed++
    if (inHost) {
      // An escape can hide a host separator; leave that reading to the ordinary GFM parser.
      if (code === 92) return nok(code)
      if (code === 46) { previousUnderscore = lastUnderscore; lastUnderscore = false; dots++ }
      else if (code === 95) lastUnderscore = true
      else if (hostBoundary(code)) inHost = false
    }
    effects.consume(code)
    return path
  }

  function finish(code: Code): State | undefined {
    if (dots <= 10 && (lastUnderscore || previousUnderscore)) return nok(code)
    effects.exit('literalAutolinkHttp')
    effects.exit('literalAutolink')
    return ok(code)
  }
}

const controlUrl: Construct = { name: 'carveGfmControlUrl', tokenize: tokenizeControlUrl }

/** Install only for candidate URLs, keeping ordinary GFM imports on their existing path. */
export function gfmControlUrl(input: string): Extension | undefined {
  return /[\x01-\x08\x0e-\x1f]/u.test(input) && /https?:\/\/[\x01-\x08\x0e-\x1f]/iu.test(input)
    ? { text: { 72: { ...controlUrl, add: 'before' }, 104: { ...controlUrl, add: 'before' } } } : undefined
}
