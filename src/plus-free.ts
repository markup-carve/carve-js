// C2-B-252, C2-B-253: the plus-free form D' of a plus form, as `carve fix` writes it.
import { scanBlocks } from './blocks.ts'
import { acquireState, type PlusRecord, releaseState } from './state.ts'

const BACKSLASH = String.fromCharCode(92)

let lastSource: string | undefined
let lastLeading = true
let lastForms: PlusRecord[] = []

/** The plus forms of `src` as the block pass finds them, effective and refused. The last result is kept for repeated calls. */
export function plusForms(src: string, leading = true): PlusRecord[] {
  if (!src.includes('+')) return []
  if (src === lastSource && leading === lastLeading) return lastForms
  const state = acquireState()
  try {
    state.frontmatterOpens = leading
    scanBlocks(state, src)
    // The pool reuses even an empty records array on the next scan. Keep the cached list independent.
    lastForms = state.plus.records.slice()
    lastSource = src
    lastLeading = leading
    return lastForms
  } finally {
    releaseState(state)
  }
}

// A line that could hold a plus form: `+` alone behind nothing, a quote mark, indentation or a marker.
const PLUS_SHAPED = /(?:^|[ \t>])\+[ \t]*\r?$/m
const PLUS_LINE_AT = /\+[ \t]*(?:\r?\n|$)/y

function effectiveAt(src: string, at: number): boolean {
  return plusForms(src).some((form) => form.plus === at && form.regionEnd >= 0)
}

/** The replacement of one effective plus form: the range of `src` it rewrites and its D' text. */
export interface PlusFreeSlice {
  start: number
  end: number
  text: string
}

function lineStartBefore(src: string, at: number): number {
  return src.lastIndexOf('\n', at - 1) + 1
}

/** C2-W-162: where the rewrite of a plus form starts, the start of its plus line or marker line. */
export function plusFormStart(src: string, record: PlusRecord): number {
  return lineStartBefore(src, record.plus)
}

/** The lines of `src` from `start` to `end`, each with its terminator. */
function lines(src: string, start: number, end: number): string[] {
  const out: string[] = []
  for (let at = start; at < end;) {
    const lf = src.indexOf('\n', at)
    const next = lf < 0 || lf >= end ? end : lf + 1
    out.push(src.slice(at, next))
    at = next
  }
  return out
}

function terminatorStart(line: string): number {
  if (line.endsWith('\r\n')) return line.length - 2
  return line.endsWith('\n') ? line.length - 1 : line.length
}

function isBlankText(text: string): boolean {
  return /^[ \t]*$/.test(text)
}

/** C2-B-252: the bytes of the region rewritten behind the host prefix; a blank line takes the prefix without its trailing spaces. */
function prefixed(line: string, prefix: string): string {
  const cut = terminatorStart(line)
  const body = line.slice(0, cut)
  if (isBlankText(body)) return prefix.replace(/[ \t]+$/, '') + line.slice(cut)
  return prefix + line
}

function unescapedSlice(src: string, record: PlusRecord): PlusFreeSlice {
  const prefix = record.prefix
  const start = lineStartBefore(src, record.plus)
  const all = lines(src, start, record.regionEnd)
  if (!record.marker) {
    const [plusLine = '', ...rest] = all
    const terminator = plusLine.slice(terminatorStart(plusLine))
    // C2-B-256: the closer of a body the plus ends stands on its own line above the blank one.
    const closer = record.closer === '' ? '' : prefix + record.closer + terminator
    const blank = prefix.replace(/[ \t]+$/, '') + terminator
    return { start, end: record.regionEnd, text: closer + blank + rest.map((line) => prefixed(line, prefix)).join('') }
  }
  const [, target = '', ...rest] = all
  const merged = src.slice(start, record.plus) + target
  return { start, end: record.regionEnd, text: merged + rest.map((line) => prefixed(line, prefix)).join('') }
}

/**
 * C2-B-252, C2-B-253: the exact D' slice of the effective plus form `record` of `src`. A `+` the rewrite turns into an
 * effective plus form is escaped, so it stays text.
 */
export function plusFreeSlice(src: string, record: PlusRecord): PlusFreeSlice | null {
  const slice = unescapedSlice(src, record)
  if (turnsFollowingPlus(src, slice)) return null
  if (!PLUS_SHAPED.test(slice.text)) return slice
  for (let round = 0; round < slice.text.length; round++) {
    const rewritten = src.slice(0, slice.start) + slice.text + src.slice(slice.end)
    const produced = plusForms(rewritten).find((form) => form.regionEnd >= 0 && form.plus >= slice.start &&
      form.plus < slice.start + slice.text.length)
    if (produced === undefined) return slice
    const at = produced.plus - slice.start
    slice.text = `${slice.text.slice(0, at)}\\${slice.text.slice(at)}`
  }
  return slice
}

/**
 * C2-B-242 reads the authored line above a plus. A refused plus right after the slice could take effect once the
 * slice is rewritten (`- +`, `>`, `+`: the line above becomes `- >`); such a rewrite is not made.
 */
function turnsFollowingPlus(src: string, slice: PlusFreeSlice): boolean {
  PLUS_LINE_AT.lastIndex = slice.end
  if (!PLUS_LINE_AT.test(src) || effectiveAt(src, slice.end)) return false
  const rewritten = src.slice(0, slice.start) + slice.text + src.slice(slice.end)
  return effectiveAt(rewritten, slice.start + slice.text.length)
}

/** `src` with each `+` that takes effect escaped as a backslash and `+`, so every plus form reads as text. */
export function escapePlusForms(src: string): string {
  let text = src
  for (let round = 0; round < src.length; round++) {
    const form = plusForms(text).find((entry) => entry.regionEnd >= 0)
    if (form === undefined) return text
    text = text.slice(0, form.plus) + BACKSLASH + text.slice(form.plus)
  }
  return text
}

/** C2-B-252: `src` with every effective plus form rewritten to its plus-free form. */
export function plusFree(src: string): string {
  let text = src
  for (let round = 0; round < src.length; round++) {
    const form = plusForms(text).find((entry) => entry.regionEnd >= 0)
    if (form === undefined) return text
    const slice = plusFreeSlice(text, form)
    if (slice === null) return text
    text = text.slice(0, slice.start) + slice.text + text.slice(slice.end)
  }
  return text
}
