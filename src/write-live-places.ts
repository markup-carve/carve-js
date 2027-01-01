// Where in a source, or in a text, a construct stands, by its key (write-live-text.ts).
import { type Attributes, attributeSink, emptyAttributes } from './ast-attributes.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { attributeKeys, COMMENT_CLOSE, commentKey, verbatimKey } from './write-live-constructs.ts'
import { openRanges } from './write-live-marks.ts'
import { COMMENT_OPEN, OPEN_BRACE } from './write-tables.ts'

function sinkKeys({ id, classes, keyValues, lang }: Attributes): string[] {
  return attributeKeys({ attrs: { classes, keyValues, ...(id === null ? {} : { id }) }, ...(lang === null ? {} : { lang }) })
}

/** The attributes, raw formats and targets that `text` can read as, in the order of the text. */
export function spelledKeys(text: string): Spelled[] {
  const found = attributeBlocks(text, 0, text.length)
  const add = (kinds: readonly string[], { index: at, 0: { length }, 1: value = '' }: RegExpExecArray): void => {
    found.push({ keys: kinds.map((kind) => `${kind} ${value}`), at, end: at + length })
  }
  for (const match of text.matchAll(/[`{]=([^}\s]+)/gu)) add(['raw'], match)
  for (const match of text.matchAll(/(?:\]\(|<)([^)>\s]*)/gu)) add(['target', 'image'], match)
  for (const match of text.matchAll(/:([\w-]+)\[/gu)) add(['inline_extension'], match)
  return found.sort((a, b) => a.at - b.at)
}

/** Source or text from `at` up to `end` that gives the constructs `keys`. */
export interface Spelled {
  at: number
  end: number
  keys: string[]
}

function attributeBlocks(source: string, from: number, to: number): Spelled[] {
  const memo = emptyMemo()
  const blocks: Spelled[] = []
  for (let at = source.indexOf(OPEN_BRACE, from); at >= 0 && at < to;) {
    const attributes = emptyAttributes()
    const end = readAttributeBlock(source, at, to, memo, attributeSink(attributes))
    if (end > 0) blocks.push({ at, end, keys: sinkKeys(attributes) })
    at = source.indexOf(OPEN_BRACE, end > 0 ? end : at + 1)
  }
  return blocks
}

export type Places = Map<string, readonly number[]>

function addPlace(places: Map<string, number[]>, key: string, at: number): void {
  const known = places.get(key)
  if (known === undefined) places.set(key, [at])
  else known.push(at)
}

/** Where each attribute of a host stands: in the blocks at its end, else in the first block that holds it (an attribute line). */
export function attributePlaces(source: string, start: number, end: number): Places {
  const places = new Map<string, number[]>()
  const blocks = attributeBlocks(source, start, end)
  let from = end
  for (const block of [...blocks].reverse()) {
    if (block.end !== from) break
    for (const key of block.keys) addPlace(places, key, block.at)
    from = block.at
  }
  for (const { at, keys } of blocks) {
    if (at >= from) break
    // What starts a block is its own; the block at its end belongs to its last inline node.
    for (const key of keys) if (at === start || !places.has(key)) places.set(key, [at])
  }
  return places
}

/** Where the attribute blocks start that end at `end`, or `end`. None of them starts in front of `from`. */
export function attributesStart(source: string, from: number, end: number): number {
  let start = end
  for (const block of attributeBlocks(source, from, end).reverse()) {
    if (block.end !== start) break
    start = block.at
  }
  return start
}

/** The first character of the construct; an ordered marker takes the backslash at its delimiter. */
export function openerPlaces(source: string, { start, end }: { start: number, end: number }): number[] {
  if (isAsciiPunctuation(source.charCodeAt(start))) return [start]
  const marker = /^[0-9A-Za-z]+(?=[.)])/u.exec(source.slice(start, Math.min(end, start + 32)))
  return marker === null ? [] : [start + marker[0].length]
}

function addTarget(places: Map<string, number[]>, target: string, at: number): void {
  addPlace(places, `target ${target}`, at)
  addPlace(places, `image ${target}`, at)
}

/** Adds the comments of `open`, which starts at `from`. The search ends at the first opener without a closer. */
function addComments(places: Map<string, number[]>, open: string, from: number): void {
  for (let at = open.indexOf(COMMENT_OPEN); at >= 0;) {
    const start = at + COMMENT_OPEN.length
    const close = open.indexOf(COMMENT_CLOSE, start)
    if (close < 0) return
    addPlace(places, commentKey(open.slice(start, close)), from + at)
    at = open.indexOf(COMMENT_OPEN, close + COMMENT_CLOSE.length)
  }
}

/** Where the constructs of a range take a backslash, by their keys. A node of a joined row has no range of its own (C2-A-158). */
export function placesByKey(source: string, start: number, end: number): Places {
  const places = new Map<string, number[]>()
  for (const { from, to, code } of openRanges(source, start, end)) {
    const open = source.slice(from, to)
    const format = code === null ? null : /^\{=([^}\s]+)\}/u.exec(open)
    if (code !== null && format !== null) addPlace(places, verbatimKey(`raw ${format[1] ?? ''}`, code), from)
    for (const { at, keys } of attributeBlocks(source, from, to)) for (const key of keys) addPlace(places, key, at)
    addComments(places, open, from)
    for (const link of open.matchAll(/\]\(([^)\s]*)/gu)) addTarget(places, link[1] ?? '', from + link.index)
  }
  return places
}
