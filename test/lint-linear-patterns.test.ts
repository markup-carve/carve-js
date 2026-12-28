import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasLinearMatcher, linearPattern, type Pattern } from '../lint/linear-patterns.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const TABLES = readFileSync(join(import.meta.dirname, '../lint/data-tables.ts'), 'utf8')

interface Compiled { source: string, flags: string, pattern: RegExp | Pattern }

/** Every pattern the generated lint rules hold, as they hold it. */
function compiled(): Compiled[] {
  const found = []
  const literal = '"(?:[^"\\\\]|\\\\.)*"'
  const line = new RegExp(`^const K\\d+ = (?:new RegExp\\((${literal}), "(\\w*)"\\)|linearPattern\\((${literal})\\))$`, 'gm')
  for (const match of TABLES.matchAll(line)) {
    if (match[3] !== undefined) {
      const source = JSON.parse(match[3]) as string
      found.push({ source, flags: '', pattern: linearPattern(source) })
    } else {
      const source = JSON.parse(match[1]!) as string
      found.push({ source, flags: match[2]!, pattern: new RegExp(source, match[2]) })
    }
  }
  return found
}

function spans(match: RegExpExecArray | null): unknown {
  if (match === null) return null
  return { index: match.index, text: match[0], groups: { ...match.indices?.groups }, named: { ...match.groups } }
}

/** Runs the pattern over the whole text without keeping the matches, so that no collection of them is measured. */
function run(pattern: RegExp | Pattern, text: string): number {
  let matches = 0
  if (pattern instanceof RegExp && !pattern.global) return Number(pattern.test(text))
  for (const match of pattern instanceof RegExp ? text.matchAll(pattern) : pattern.matchAll(text)) matches += match.length
  return matches
}

/** Milliseconds of CPU time since `before`. */
function cpuMs(before: NodeJS.CpuUsage): number {
  const spent = process.cpuUsage(before)
  return (spent.user + spent.system) / 1000
}

/** The input size of the first look and, unless the shape is slow, of the small side of the measurement. */
const SIZE = 4096

/** The large side is this many times longer: linear work reads an excess of about 1, quadratic work of about 8. */
const FACTOR = 8

/** Milliseconds of CPU time at `SIZE` that make a shape a suspect. Quadratic work takes over ten times as long. */
const SUSPECT_MS = 0.5

/** CPU time at `SIZE` from which a quarter of the size is measured: enough to read, and quadratic work costs a 16th. */
const SLOW_MS = 5

/** CPU time at `SIZE` that needs no measurement: cubic work takes seconds there and would take hours on the large side. */
const HOPELESS_MS = 500

/**
 * The reading of a repeated shape when it grows past linear, else undefined. One run at `SIZE` only picks the
 * suspects: load can add one but never hide one. The verdict is `linearityExcess`, which compares the CPU time of equal
 * amounts of input in interleaved rounds.
 */
function growth(pattern: RegExp | Pattern, make: (size: number) => string): string | undefined {
  const first = make(SIZE)
  let fastest = Number.POSITIVE_INFINITY
  // The first run may pay for compiling the pattern, so a suspect gets two more.
  for (let again = 0; again < 3; again++) {
    const before = process.cpuUsage()
    run(pattern, first)
    const ms = cpuMs(before)
    if (ms < SUSPECT_MS) return undefined
    if (ms > HOPELESS_MS) return `${ms.toFixed(0)} ms at ${SIZE} characters`
    fastest = Math.min(fastest, ms)
  }
  const size = fastest > SLOW_MS ? SIZE / 4 : SIZE
  const small = make(size)
  const large = make(size * FACTOR)
  const excess = linearityExcess(() => run(pattern, small), () => run(pattern, large), FACTOR, 2)
  return excess > LINEARITY_LIMIT ? `${excess.toFixed(1)} times linear` : undefined
}

/**
 * The first line of one short unit repeated, built from the characters the pattern names, that it does not scan in
 * linear time. One is enough: a quadratic pattern has many, and each takes a while to confirm.
 */
function slowShape({ source, flags, pattern }: Compiled): string | undefined {
  const named = [...new Set(source.replace(/\\[dswbDSWB]/g, '').replace(/[A-Za-z0-9]/g, ''))]
  const alphabet = ['a', ' ', '\t', ...named.filter((char) => char !== ' ').slice(0, 14)]
  const units = alphabet.flatMap((first) => [first, ...alphabet.map((second) => first + second)])
  for (const unit of units) {
    for (const suffix of ['', ']', ']:', ')']) {
      // A lead that is no space puts the run inside the line, where a lazy part before a trailing class rescans it.
      for (const lead of ['', 'a']) {
        const grew = growth(pattern, (size) => lead + unit.repeat(Math.ceil(size / unit.length)) + suffix)
        if (grew !== undefined) {
          return `/${source}/${flags} ${JSON.stringify(lead + unit)}${JSON.stringify(suffix)} ${grew}`
        }
      }
    }
  }
  return undefined
}

/** A pseudo-random line of pieces; every fifteenth is a bracketed label with no inner `]`, the shape of a definition. */
function randomLine(pieces: readonly string[], round: number, next: (limit: number) => number): string {
  let text = round % 3 === 0 ? '[' : ''
  const length = next(16)
  const pool = round % 15 === 0 ? pieces.filter((piece) => !piece.includes(']')) : pieces
  for (let at = 0; at < length; at++) text += pool[next(pool.length)]
  if (round % 5 === 0) return `${text}]:`
  return round % 5 === 1 ? `${text}\\` : text
}

describe('linear matchers for lint-model patterns (carve#6297)', () => {
  const linear = compiled().filter((entry) => hasLinearMatcher(entry.source))

  it('stand for the patterns the lint model states', () => {
    expect(new Set(linear.map((entry) => entry.source)).size).toBe(2)
  })

  // Random short lines over the characters and pieces the patterns name.
  it('give the matches, spans and groups of the RegExp they replace', () => {
    const alphabet = ['[', ']', '(', ')', '\\', ' ', '\t', '\n', ':', 'a', '] (', '](', '[a] (b)', ' \t(', '\\\\',
      '<', '>', '!', '-', '/', 'b', '<!--', '-->', '<b>', '</b', '<a x', '<<', '\r']
    let state = 11
    const next = (limit: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
      return (state >>> 8) % limit
    }
    for (const { source } of linear) {
      const pattern = linearPattern(source)
      const sticky = new RegExp(source, 'd')
      const global = new RegExp(source, 'gd')
      let hits = 0
      for (let round = 0; round < 20000; round++) {
        const text = randomLine(alphabet, round, next)
        const label = `${source} ${JSON.stringify(text)}`
        expect(pattern.test(text), label).toBe(sticky.test(text))
        expect(spans(pattern.exec(text)), label).toEqual(spans(sticky.exec(text)))
        expect([...pattern.matchAll(text)].map(spans), label).toEqual([...text.matchAll(global)].map(spans))
        if (sticky.test(text)) hits++
      }
      expect(hits, source).toBeGreaterThan(30)
    }
  })

  // The class guard: linear patterns read an excess of about 1, the two controls below about 7 to 8.
  it('keeps every lint-model pattern linear on repeated short units', () => {
    expect(compiled().map(slowShape).filter((shape) => shape !== undefined)).toEqual([])
  }, 300_000)

  // The control: the guard has to name quadratic patterns, or its pass above means nothing.
  it.each([
    ['a lazy part before a trailing class', '^[ \\t]*(?:> [ \\t]*)*(?<c>[^\\n]*?)[ \\t]*$', ''],
    ['a bracket run rescanned from each opener', '(?<link>\\[[^\\]\\n]+\\][ \\t]+\\((?<dest>[^)\\n]*)\\))', 'gd'],
  ])('names a quadratic pattern: %s', (_name, source, flags) => {
    expect(slowShape({ source, flags, pattern: new RegExp(source, flags) })).toContain('times linear')
  }, 60_000)

  it('names a pattern worse than quadratic without running the large side', () => {
    const sizes: number[] = []
    const pattern: Pattern = {
      source: 'a',
      test: () => false,
      exec: () => null,
      matchAll: (text) => {
        sizes.push(text.length)
        const before = process.cpuUsage()
        while (cpuMs(before) < HOPELESS_MS + 100);
        return []
      },
    }
    expect(slowShape({ source: 'a', flags: '', pattern })).toContain(`ms at ${SIZE} characters`)
    expect(sizes).toEqual([SIZE])
  })
})
