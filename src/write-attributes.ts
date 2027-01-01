// The brace block of a node (C2-W-047 to C2-W-050): the id, the classes, the language, the keys.
import {
  ATTR_QUOTE, CELL_PIPE, CLOSE_BRACE, CODE_MARK, ESCAPE_MARK, NONBARE_KEY_STARTS, OPEN_BRACE, needsAttributeQuote,
} from './write-tables.ts'
import { forEachSlot, type Node } from './ast.ts'
import { BACKSLASH, QUOTE_MARK, UNDERSCORE } from './chars.ts'
import { isAsciiLetter, isAsciiNameCharacter, isAsciiPunctuation } from './unicode.ts'

/** C2-I-030: a name is one or more ASCII letters, digits, `_` and `-`. */
export function isName(text: string): boolean {
  if (text.length === 0) return false
  for (let at = 0; at < text.length; at++) if (!isAsciiNameCharacter(text.charCodeAt(at))) return false
  return true
}

/** C2-I-030: a key is an ASCII letter or `_`, then name characters. */
export function isKey(text: string): boolean {
  const first = text.charCodeAt(0)
  return isName(text) && (isAsciiLetter(first) || first === UNDERSCORE)
}

/** C2-I-032: an unquoted value has no space, tab, quote, backslash, pipe or closing brace. */
function isUnquoted(value: string): boolean {
  if (value.length === 0) return false
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at)
    if (needsAttributeQuote(code)) return false
  }
  return true
}

export function quotedEscape(value: string, at: number): boolean {
  if (value[at] === ATTR_QUOTE) return true
  return value[at] === ESCAPE_MARK && (at + 1 === value.length || isAsciiPunctuation(value.charCodeAt(at + 1)))
}

/**
 * `value` in double quotes (C2-I-033): a quote takes a backslash, and so does a backslash that
 * would otherwise be read as an escape, which is one before ASCII punctuation or the closing quote.
 */
export function quoted(value: string, pipes = false, ticks = false): string {
  let out: string = ATTR_QUOTE
  for (let at = 0; at < value.length; at++) {
    const char = value[at]!
    if (quotedEscape(value, at) || (pipes && char === CELL_PIPE) || (ticks && char === CODE_MARK)) out += '\\'
    out += char
  }
  return `${out}${ATTR_QUOTE}`
}

/** C2-W-050: an attribute block is one line, so a line feed of a value is written as a space (reported by the writer). */
export function spelledValue(value: string): string {
  return value.includes('\n') ? value.replaceAll('\n', ' ') : value
}

/** C2-W-049, C2-W-050: one key with its value. */
function keyPart(key: string, value: string, pipes: boolean, ticks: boolean): string {
  // C2-I-031: a bare key does not start with `_`.
  if (value === '') return key.length > 0 && NONBARE_KEY_STARTS.includes(key[0]!) ? `${key}=""` : key
  const spelled = spelledValue(value)
  return `${key}=${isUnquoted(spelled) && !(ticks && spelled.includes(CODE_MARK)) ? spelled : quoted(spelled, pipes, ticks)}`
}

export interface BlockParts {
  /** What stands before the id: the alignment mark of a cell (C2-W-062). */
  mark?: string
  /** Keys that introduce the block before the keys of `attrs`. */
  keys?: readonly (readonly [string, string])[]
  /** Keys made from fields after the retained keys of `attrs` (C2-W-136). */
  keysAfterAttrs?: readonly (readonly [string, string])[]
  /** Classes that the opener of the block stands for and that are not written (C2-W-039, C2-W-081). */
  skipClasses?: readonly number[]
  /** Keys of `attrs` written from another field instead (C2-W-136). */
  skipKeys?: readonly string[]
  /** C2-B-166, C2-B-169: the block stands in a table row, where a bare pipe would close the row or split a cell. */
  pipes?: boolean
  /** C2-B-169: a bare backtick of the block would pair with one behind a pipe of its row. */
  ticks?: boolean
}

const NONE: readonly never[] = []

function classParts(classes: readonly string[], parts: string[], extra: BlockParts | undefined): void {
  const skip = extra?.skipClasses ?? NONE
  for (let at = 0; at < classes.length; at++) {
    if (skip.includes(at)) continue
    const name = classes[at]!
    // C2-W-048: a class the `.name` form cannot hold is a quoted `class` key at its place.
    parts.push(isName(name) ? `.${name}` : `class=${quoted(name, extra?.pipes, extra?.ticks)}`)
  }
}

function keyParts(keyValues: readonly [string, string][], parts: string[], extra: BlockParts | undefined): void {
  const pipes = extra?.pipes === true
  const ticks = extra?.ticks === true
  for (const [key, value] of extra?.keys ?? NONE) parts.push(keyPart(key, value, pipes, ticks))
  const skip = extra?.skipKeys ?? NONE
  for (const [key, value] of keyValues) if (isKey(key) && !skip.includes(key)) parts.push(keyPart(key, value, pipes, ticks))
  for (const [key, value] of extra?.keysAfterAttrs ?? NONE) parts.push(keyPart(key, value, pipes, ticks))
}

function idPart(id: string | undefined, parts: string[], extra: BlockParts | undefined): void {
  if (id !== undefined) parts.push(isName(id) ? `#${id}` : `id=${quoted(id, extra?.pipes, extra?.ticks)}`)
}

/** C2-W-048: the brace block of `node`, or the empty string when it has nothing to write. */
export function braceBlock(node: Node, extra?: BlockParts): string {
  return extra === undefined && keysOnly(node) ? keysBlock(node.attrs?.keyValues ?? NONE) : partsBlock(node, extra)
}

/** C2-I-030: a language tag is empty or runs of letters and digits joined by single hyphens. */
export const LANGUAGE = /^(?:[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)?$/u

/** Whether the attribute block of `node` has its id, its classes and its language in a form that reads back. */
function fitsOneLine({ attrs, lang }: Node): boolean {
  return (lang === undefined || LANGUAGE.test(lang)) && attrs?.id?.includes('\n') !== true &&
    attrs?.classes?.some((name) => name.includes('\n')) !== true
}

/** C2-W-050, C2-W-117: `node` as an attribute block of one line can hold it. Another block would read as text and take the
 * node with it. */
function onOneLine(node: Node): Node {
  if (fitsOneLine(node)) return node
  const { attrs, lang, ...rest } = node
  const host: Node = rest
  if (attrs !== undefined) {
    host.attrs = { ...attrs }
    if (attrs.id !== undefined) host.attrs.id = spelledValue(attrs.id)
    if (attrs.classes !== undefined) host.attrs.classes = attrs.classes.map(spelledValue)
  }
  if (lang !== undefined && LANGUAGE.test(lang)) host.lang = lang
  return host
}

function partsBlock(supplied: Node, extra: BlockParts | undefined): string {
  const node = onOneLine(supplied)
  const attrs = node.attrs
  const parts: string[] = []
  if (attrs !== undefined) idPart(attrs.id, parts, extra)
  classParts(attrs?.classes ?? NONE, parts, extra)
  const lang = node.lang
  if (lang !== undefined) parts.push(`:${lang}`)
  keyParts(attrs?.keyValues ?? NONE, parts, extra)
  const mark = extra?.mark ?? ''
  if (mark !== '') parts.unshift(mark)
  return parts.length === 0 ? '' : `${OPEN_BRACE}${parts.join(' ')}${CLOSE_BRACE}`
}

function keysOnly(node: Node): boolean {
  return node.lang === undefined && node.attrs?.id === undefined && node.attrs?.classes === undefined
}

/** `braceBlock` of a node with keys only. */
function keysBlock(keyValues: readonly [string, string][]): string {
  let block = ''
  for (const [key, value] of keyValues) if (isKey(key)) block += `${block === '' ? OPEN_BRACE : ' '}${keyPart(key, value, false, false)}`
  return block === '' ? '' : `${block}${CLOSE_BRACE}`
}

/** Whether a value of `keyValues` holds a line feed (C2-W-050). */
export function holdsLineFeed(keyValues: readonly (readonly [string, string])[] | undefined): boolean {
  if (keyValues === undefined) return false
  for (let at = 0; at < keyValues.length; at++) if (keyValues[at]![1].includes('\n')) return true
  return false
}

export function holdsLineFeedValue(item: Node): boolean {
  if (holdsLineFeed(item.attrs?.keyValues)) return true
  let found = false
  forEachSlot(item, (children) => { found ||= children.some(holdsLineFeedValue) })
  return found
}

/** C2-W-050: a copy of `tree` with each key value in the spelling the writer gives it, or undefined where none changes. */
export function withSpelledValues(tree: Node): Node | undefined {
  if (!holdsLineFeedValue(tree)) return undefined
  const copy = structuredClone(tree)
  const visit = (item: Node): void => {
    const keyValues = item.attrs?.keyValues
    if (keyValues !== undefined) item.attrs!.keyValues = keyValues.map(([key, value]): [string, string] => [key, spelledValue(value)])
    forEachSlot(item, (children) => { for (const child of children) visit(child) })
  }
  visit(copy)
  return copy
}

/**
 * C2-W-040: a double quote the title reader would take as the closing one takes a backslash. Markup such as a link
 * title or an attribute value writes it bare; the inline writer already escapes one of text.
 */
export function titleQuotes(spelled: string): string {
  if (!spelled.includes(ATTR_QUOTE)) return spelled
  let out = ''
  let from = 0
  for (let at = 0; at < spelled.length; at++) {
    const code = spelled.charCodeAt(at)
    if (code === BACKSLASH) at++
    else if (code === QUOTE_MARK) {
      out += `${spelled.slice(from, at)}\\`
      from = at
    }
  }
  return out + spelled.slice(from)
}
