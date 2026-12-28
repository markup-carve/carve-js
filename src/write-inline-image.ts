// The inline nodes as Carve source (C2-W-069 to C2-W-080, C2-W-116). A line break of the
// content is a line feed in the string; the block that holds the content places the lines.
import {
  ALT_BRACKET_RISK, ANGLE_CLOSE, ANGLE_OPEN, BRACKET_CLOSE, BRACKET_OPEN, CODE_MARK, COLON_MARK, COMMENT_FENCE, COMMENT_MARK,
  EDITORIAL_MARK, ESCAPE_MARK, LABEL_MARK, OPEN_BRACE, TAIL_CLOSE, TAIL_OPEN, TITLE_QUOTES, XREF_OPEN, isBracketMark,
} from './write-tables.ts'
import { foldLabel } from './ast-attributes.ts'
import { inlineContent } from './ast-blocks.ts'
import type {
  ImageNode
} from './ast.ts'
import { emailEnd, urlEnd } from './inline-atoms.ts'
import { divRunLength, isListMarker, isThematicBreak, orderedDelimiter, rowClosingPipe } from './lines.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { escapePipes, isLabelSpace, labelLike, rawReference, target } from './write-inline-links.ts'
import { IN_BRACKET, IN_CELL, IN_NOTE, TICKED_CELL } from './write-inline.ts'
import { lose, type ReadbackWriter, type RepairWriter, type Writer } from './write-state.ts'


export function imageNode(w: ReadbackWriter & RepairWriter & Pick<Writer, 'forms' | 'bareAlts' | 'otherAltForm'>,
  node: ImageNode, flags: number): string {
  const raw = rawReference(w, node, flags)
  if (raw !== null) return `!${raw}`
  const pipes = (flags & IN_CELL) !== 0
  if (node.key === undefined && /[\r\n]/u.test(node.tooltip ?? '')) lose(w, node, 'tooltip')
  const bracketed = (flags & (IN_NOTE | IN_BRACKET)) !== 0
  const alt = w.directSpelling ? directAlt(node.alt ?? '') : collapsedAlt(node, imageAlt(node, w.bareAlts, bracketed, w))
  return `![${altInPlace(alt, pipes)}]${target(node, node.src, pipes, (flags & TICKED_CELL) !== 0)}`
}

/** A spelled alt text with the escapes of the place it stands in. */
export function altInPlace(alt: string, inCell: boolean): string {
  return inCell ? escapePipes(alt) : protectAltLines(alt)
}

/** C2-W-092, C2-W-097: only interior lines can stand alone between the image brackets.
 * Pipe cells join the lines and escape their own separators instead. */
function protectAltLines(alt: string): string {
  if (!alt.includes('\n')) return alt
  const lines = alt.split('\n')
  for (let i = 1; i < lines.length - 1; i++) {
    const line = lines[i]!
    if (isThematicBreak(line, 0, line.length) || rowClosingPipe(line, 0, line.length) >= 0) lines[i] = '\\' + line
  }
  return lines.join('\n')
}

/** C2-W-075: the alt text of a collapsed or shortcut reference folds to its key (C2-I-079), or a spelling of it does. */
export function collapsedAlt(node: ImageNode, alt: string): string {
  const key = node.key
  if ((node.refForm !== 'collapsed' && node.refForm !== 'shortcut') || key === undefined || foldLabel(alt) === key) return alt
  return labelLike(alt, key, (candidate) => {
    const read = inlineContent(`![${candidate}][]`)
    const image = read.length === 1 ? read[0] : undefined
    return image?.type === 'image' && image.key === key && image.alt === node.alt
  })
}

/**
 * The brackets of `alt` outside raw content that have no partner in it. Unescaped, a `[^` and its partner read as a
 * footnote label and end the image text early, so a `]` right behind `[^` counts as one, and a lone `]` after such a
 * pair takes over its `[`.
 */
export function unpartnered(alt: string, raw: Uint8Array, lone: Set<number>, swap: boolean): void {
  const open: number[] = []
  const notes: number[] = []
  for (let at = 0; at < alt.length; at++) {
    if (raw[at] === 1) continue
    if (alt[at] === BRACKET_OPEN) open.push(at)
    else if (alt[at] !== BRACKET_CLOSE) continue
    else if (at >= 2 && alt[at - 1] === LABEL_MARK && open.at(-1) === at - 2) lone.add(at)
    else if (open.length > 0) at = closeBracket(alt, open.pop()!, at, notes, raw)
    else lone.add((swap ? notes.pop() : undefined) ?? at)
  }
  for (const at of open) lone.add(at)
}

/** C2-I-066 to C2-I-069: the end of the link tail whose `(` is at `at` of `alt`, or -1; it stands on one line. */
export function tailEnd(alt: string, at: number): number {
  let level = 0
  let p = at + 1
  // The writer doubles every backslash before punctuation (C2-W-097), so no backslash of the alt escapes a parenthesis.
  for (; p < alt.length && !isLabelSpace(alt.charCodeAt(p)); p++) {
    if (alt[p] === TAIL_OPEN) level++
    else if (alt[p] === TAIL_CLOSE && level-- === 0) return p + 1
  }
  return level === 0 && alt[p] === ' ' ? titleTailEnd(alt, p + 1) : -1
}

/** C2-I-068: the end of a quoted title at `at` of `alt`, optional spaces and `)`, or -1. */
export function titleTailEnd(alt: string, at: number): number {
  const quote = alt[at]
  if (quote === undefined || !TITLE_QUOTES.includes(quote)) return -1
  let q = at + 1
  while (q < alt.length && alt[q] !== quote && alt[q] !== '\n') q++
  if (alt[q] !== quote) return -1
  q++
  while (alt[q] === ' ') q++
  return alt[q] === TAIL_CLOSE ? q + 1 : -1
}

/** Closes the pair `opener` at `at` and returns the offset the scan goes on from: a link tail glued to it is an atom. */
export function closeBracket(alt: string, opener: number, at: number, notes: number[], raw: Uint8Array): number {
  if (alt[opener + 1] === LABEL_MARK) {
    notes.push(at)
    return at
  }
  const end = alt[at + 1] === TAIL_OPEN && raw[at + 1] !== 1 ? tailEnd(alt, at + 1) : -1
  return end < 0 ? at : end - 1
}

/**
 * The end of the code span, braced comment, autolink or cross-reference that opens at `at` of `alt`, -1 if a code span
 * or comment has no closer, 0 if none opens (C2-I-005).
 */
export function atomEnd(alt: string, at: number): number {
  if (alt[at] === ANGLE_OPEN) return angleAtomEnd(alt, at)
  if (alt[at] === OPEN_BRACE && (alt[at + 1] === EDITORIAL_MARK || alt[at + 1] === COMMENT_MARK)) {
    const close = alt.indexOf(`${alt[at + 1]!}}`, at + 2)
    return close < 0 ? -1 : close + 2
  }
  if (alt[at] !== CODE_MARK || alt[at - 1] === CODE_MARK) return 0
  let size = 1
  while (alt[at + size] === CODE_MARK) size++
  for (let next = alt.indexOf(CODE_MARK, at + size); next >= 0; next = alt.indexOf(CODE_MARK, next + 1)) {
    let length = 1
    while (alt[next + length] === CODE_MARK) length++
    if (length === size) return next + size
    next += length - 1
  }
  return -1
}

/** C2-I-073, C2-I-096: the end of the autolink or cross-reference at `at` of `alt`, or 0. */
export function angleAtomEnd(alt: string, at: number): number {
  if (alt.startsWith(XREF_OPEN, at)) {
    let close = at + XREF_OPEN.length
    while (close < alt.length && alt[close] !== ANGLE_CLOSE && alt[close] !== ' ' && alt[close] !== '\n') close++
    return alt[close] === ANGLE_CLOSE && close > at + XREF_OPEN.length ? close + 1 : 0
  }
  let close = urlEnd(alt, at + 1, alt.length)
  if (close < 0) close = emailEnd(alt, at + 1, alt.length)
  return close < 0 ? 0 : close + 1
}

/**
 * Marks the content of code spans, braced comments, autolinks and cross-references in `alt` as raw. An opener with no
 * closer in `alt` counts as lone: its content is raw, so the reader would take a closer behind the image and end the
 * image text early.
 */
export function rawAtoms(alt: string, lone: Set<number>): Uint8Array {
  const raw = new Uint8Array(alt.length)
  for (let at = 0; at < alt.length; at++) {
    const end = atomEnd(alt, at)
    if (end > 0) raw.fill(1, at, end)
    if (end > 0) at = end - 1
    else if (end < 0) lone.add(at)
    while (end < 0 && alt[at] === CODE_MARK && alt[at + 1] === CODE_MARK) lone.add(++at)
  }
  return raw
}

/**
 * C2-W-097: alt text doubles a backslash before ASCII punctuation or at its end, and escapes a bracket with no partner.
 * An opener of raw content with no closer takes one for the same reason (G-G8 in _SPEC_GAPS.md).
 */
export function altSource(alt: string, bare = false, swap = true, every = false): string {
  const lone = new Set<number>()
  const raw = rawAtoms(alt, lone)
  if (every) everyBracket(alt, raw, lone)
  else if (!bare) unpartnered(alt, raw, lone, swap)
  return escapeAlt(alt, lone)
}

/** The experiment quotes raw openers locally. Repeated failed starts must never scan the same suffix. */
function directAlt(alt: string): string {
  const lone = new Set<number>()
  const open: number[] = []
  for (let at = 0; at < alt.length; at++) {
    const char = alt[at]
    if (char === BRACKET_OPEN) open.push(at)
    else if (char === BRACKET_CLOSE) {
      const start = open.pop()
      if (start === undefined) lone.add(at)
      else if (alt[start + 1] === LABEL_MARK || alt[at + 1] === TAIL_OPEN) {
        lone.add(start)
        lone.add(at)
      }
    } else if (char === CODE_MARK || char === ANGLE_OPEN ||
      (char === OPEN_BRACE && (alt[at + 1] === EDITORIAL_MARK || alt[at + 1] === COMMENT_MARK))) lone.add(at)
  }
  for (const at of open) lone.add(at)
  return escapeAlt(alt, lone)
}

function escapeAlt(alt: string, lone: Set<number>): string {
  altListMarkers(alt, lone)
  let out = ''
  for (let at = 0; at < alt.length; at++) {
    const char = alt[at]!
    if (char === ESCAPE_MARK && (at + 1 === alt.length || isAsciiPunctuation(alt.charCodeAt(at + 1)))) out += '\\'
    else if (lone.has(at)) out += '\\'
    out += char
  }
  return out
}

/** C2-W-097: a continued alt line must not become a list item in its enclosing block. */
export function altListMarkers(alt: string, lone: Set<number>): void {
  for (let start = alt.indexOf('\n') + 1; start > 0 && start < alt.length; start = alt.indexOf('\n', start) + 1) {
    const end = alt.indexOf('\n', start)
    const lineEnd = end < 0 ? alt.length : end
    const marker = altLineMarker(alt, start, lineEnd)
    if (marker >= 0) lone.add(marker)
    if (end < 0) break
  }
}

/** Escape the first punctuation mark of a continued alt line's block opener. */
function altLineMarker(alt: string, start: number, end: number): number {
  if (alt[start] === COLON_MARK) {
    const line = alt.slice(start, end) + (end === alt.length ? BRACKET_CLOSE : '')
    if (divRunLength(line, 0, line.length) > 0) return start
  } else if (alt.startsWith(COMMENT_FENCE, start)) return start
  if (!isListMarker(alt, start, end)) return -1
  const delimiter = orderedDelimiter(alt, start, end)
  return delimiter < 0 ? start : delimiter
}

/** Every bracket of `alt` outside raw content, which then pairs with nothing. */
export function everyBracket(alt: string, raw: Uint8Array, lone: Set<number>): void {
  for (let at = 0; at < alt.length; at++) if (raw[at] !== 1 && isBracketMark(alt[at])) lone.add(at)
}

/**
 * C2-W-089, C2-W-097: the alt text of an image as C2-W-097 spells it. The clause's bracket count cannot see every atom
 * (a reference label after `[^` is taken whole, C2-I-076), so where that spelling does not read back as the image with
 * its alt, the alt is written with its brackets bare, then with each bracket without a partner escaped itself rather
 * than the `]` of a `[^` pair, then with every bracket escaped; the first of these forms that reads back is taken, or
 * the first that reads back where no `%%` cuts a label. `other` learns that the clause's form was not taken.
 */
export function imageAlt(node: ImageNode, bare: boolean, bracketed = false, other?: Pick<Writer, 'otherAltForm'>): string {
  const alt = node.alt ?? ''
  const spelled = altSource(alt, bare)
  // C2-W-075: a collapsed or shortcut alt is checked against its key by `collapsedAlt`.
  const keyed = node.refForm === 'collapsed' || node.refForm === 'shortcut'
  if (bare || keyed || !mayMisread(alt)) return spelled
  const tail = node.key === undefined ? '()' : '[k]'
  // C2-W-005: another form only where this one does not read back. In brackets a `%%` in the alt can cut a label.
  if (bracketed ? readsBackAlt(spelled, alt, tail) : readsAsAlt(spelled, alt, tail, false)) return spelled
  if (other !== undefined) other.otherAltForm = true
  const forms = altForms(alt)
  return forms.find((form) => readsBackAlt(form, alt, tail)) ?? forms.find((form) => readsAsAlt(form, alt, tail, false)) ?? spelled
}

/** The forms of an alt text in the order they are taken, the one of C2-W-097 first and the one with every bracket escaped last. */
export function altForms(alt: string): string[] {
  return [...new Set([altSource(alt), altSource(alt, true), altSource(alt, false, false), altSource(alt, false, true, true)])]
}

/**
 * Whether `alt` holds a bracket beside a form that changes how brackets pair: a caret (C2-I-087, C2-I-089), a tail or
 * label glued to a closing bracket (C2-I-066, C2-I-072), or the opener of an atom (C2-I-005). Brackets with none of
 * these pair as C2-W-097 counts them.
 */
export function mayMisread(alt: string): boolean {
  return (alt.includes(BRACKET_OPEN) || alt.includes(BRACKET_CLOSE)) && ALT_BRACKET_RISK.test(alt)
}

/**
 * Whether `![spelled]` with `tail` reads as one image whose alt is `alt` (C2-I-074), wherever it stands: behind many
 * images that never form, a `%%` cuts a label in the alt.
 */
export function readsBackAlt(spelled: string, alt: string, tail: string): boolean {
  return readsAsAlt(spelled, alt, tail, false) && (!spelled.includes('%%') || readsAsAlt(spelled, alt, tail, true))
}

function readsAsAlt(spelled: string, alt: string, tail: string, cutsLabels: boolean): boolean {
  const [image, ...rest] = inlineContent(`![${spelled}]${tail}`, cutsLabels)
  return rest.length === 0 && image?.type === 'image' && image.alt === alt
}
