import { cloneTree, forEachSlot, type DocumentNode, type Node } from './ast.ts'
import { CarveOptionError } from './options.ts'
import { validateTree } from './ast-validate.ts'
import { codePointBefore, isAsciiDigit, isWordCharacter, NO_CHARACTER } from './unicode.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { quoteOpens } from './quote-rule.ts'
import { quoteGlyphsForLocale, type QuoteCharacters } from './typography-locales.ts'

/** @experimental Staged (C2-T-061): the shape may change in a 0.2.x minor. */
export interface TreeTypographyOptions {
  locale?: string
  extensions?: readonly ExtensionDefinition[]
}

type Quotes = QuoteCharacters
interface QuoteContext { previous: string, convertedOpener: boolean }

/** What a quote sees beside it where a node stands: no word character, no opening punctuation and not the end. */
const NODE = '⟂'

function dashGlyphs(length: number): string {
  if (length % 3 === 0) return '—'.repeat(length / 3)
  if (length % 2 === 0) return '–'.repeat(length / 2)
  return '—' + dashGlyphs(length - 3)
}

function quoteGlyph(mark: string, context: QuoteContext, next: string, quotes: Quotes): [string, boolean] {
  const before = context.previous.codePointAt(0) ?? NO_CHARACTER
  const after = next.codePointAt(0) ?? NO_CHARACTER
  if (mark === "'" && (isAsciiDigit(after) || (isWordCharacter(before) && isWordCharacter(after)))) return ['’', false]
  const opens = context.convertedOpener || quoteOpens(before, after)
  return [mark === '"' ? quotes[opens ? 0 : 1]! : quotes[opens ? 2 : 3]!, opens]
}

const TOKENS = /["']|-{2,}|\.{3,}/gu
const URL_SOURCE = String.raw`(?<![\p{L}\p{N}_])(?:https?:\/\/|www\.)[^\s"'<>]+(?:'(?=[\p{L}\p{N}])[^\s"'<>]*)*`
const SINGLE_NODE_TOKENS = new RegExp(String.raw`${URL_SOURCE}|["']|-{2,}|\.{3,}`, 'gu')
const URLS = new RegExp(URL_SOURCE, 'gu')
interface UrlRange { start: number, end: number }
interface UrlMask { ranges: UrlRange[], offset: number, cursor: number }
interface TextBoundaryMap { source: number[], output: number[], cursor: number }

function mapBoundaries(map: TextBoundaryMap, sourceStart: number, sourceEnd: number,
  outputStart: number, outputEnd: number, replaced: boolean): void {
  while (map.cursor < map.source.length && map.source[map.cursor]! <= sourceEnd) {
    const boundary = map.source[map.cursor]!
    map.output.push(replaced && boundary > sourceStart ? outputEnd : outputStart + boundary - sourceStart)
    map.cursor++
  }
}

function urlRanges(value: string): UrlRange[] {
  const ranges: UrlRange[] = []
  for (const match of value.matchAll(URLS)) {
    const token = match[0]
    const trailingDots = !/[?#]/u.test(token) && token.endsWith('...') ? 3 : 0
    ranges.push({ start: match.index, end: match.index + token.length - trailingDots })
  }
  return ranges
}

function urlProtectedPrefix(mask: UrlMask, start: number, length: number): number {
  const at = mask.offset + start
  while (mask.cursor < mask.ranges.length && mask.ranges[mask.cursor]!.end <= at) mask.cursor++
  const range = mask.ranges[mask.cursor]
  return range !== undefined && range.start <= at && at < range.end ? Math.min(length, range.end - at) : 0
}

function replacement(token: string): string {
  if (token[0] === '-') return dashGlyphs(token.length)
  if (/^\.{3,}$/u.test(token)) return '…'.repeat(Math.floor(token.length / 3)) + '.'.repeat(token.length % 3)
  if ((token.startsWith('http://') || token.startsWith('https://') || token.startsWith('www.')) && !/[?#]/u.test(token)) {
    return token.replace(/\.{3}$/u, '…')
  }
  return token
}

function lastCharacter(value: string): string {
  return String.fromCodePoint(codePointBefore(value, value.length))
}

function punctuationGlyph(token: string, context: QuoteContext, next: string, quotes: Quotes,
  mask: UrlMask | undefined, start: number): [string, boolean] {
  const protectedPrefix = mask === undefined ? 0 : urlProtectedPrefix(mask, start, token.length)
  if (protectedPrefix === token.length) return [token, false]
  if (token === '"' || token === "'") return quoteGlyph(token, context, next, quotes)
  return [token.slice(0, protectedPrefix) + replacement(token.slice(protectedPrefix)), false]
}

function prosePunctuation(value: string, quotes: Quotes, context: QuoteContext, following: string,
  mask?: UrlMask, boundaries?: TextBoundaryMap): string {
  let output = ''
  let end = 0
  for (const match of value.matchAll(mask === undefined ? SINGLE_NODE_TOKENS : TOKENS)) {
    const start = match.index
    const between = value.slice(end, start)
    if (boundaries !== undefined) mapBoundaries(boundaries, end, start, output.length, output.length + between.length, false)
    output += between
    if (between.length > 0) {
      context.previous = lastCharacter(between)
      context.convertedOpener = false
    }
    const token = match[0]
    end = start + token.length
    const next = end < value.length ? String.fromCodePoint(value.codePointAt(end)!) : following
    const [glyph, opened] = punctuationGlyph(token, context, next, quotes, mask, start)
    if (boundaries !== undefined) mapBoundaries(boundaries, start, end, output.length, output.length + glyph.length, true)
    output += glyph
    context.previous = lastCharacter(glyph)
    context.convertedOpener = opened
  }
  const tail = value.slice(end)
  if (boundaries !== undefined) mapBoundaries(boundaries, end, value.length, output.length, output.length + tail.length, false)
  if (tail.length > 0) {
    context.previous = lastCharacter(tail)
    context.convertedOpener = false
  }
  return output + tail
}

/** The character a quote sees at the start of `node`, as the parser reads the source of the node (C2-I-104). */
function firstCharacter(node: Node): string {
  if (node.type === 'text') return String.fromCodePoint(node.value.codePointAt(0)!)
  if (node.type === 'non_breaking_space' || node.type === 'soft_break' || node.type === 'hard_break') return ' '
  // Only a line comment gets here: it takes the whitespace before it and runs to the end of its line.
  if (node.type === 'comment') return ' '
  return node.type === 'smart_punctuation' ? node.source.slice(0, 1) : NODE
}

/** What stands behind each child, '' at the end of the slot. A braced comment is transparent (C2-I-026). */
function followingCharacters(children: readonly Node[]): string[] {
  const following = new Array<string>(children.length)
  let next = ''
  for (let index = children.length - 1; index >= 0; index--) {
    following[index] = next
    const child = children[index]!
    if (child.type === 'comment' && child.form === 'braced') continue
    if (child.type === 'text' && child.value.length === 0) continue
    next = firstCharacter(child)
  }
  return following
}

function transformChildren(children: readonly Node[], quotes: Quotes, declarations: DocumentNode['extensions']): void {
  const following = followingCharacters(children)
  const context: QuoteContext = { previous: '', convertedOpener: false }
  for (let index = 0; index < children.length;) {
    const child = children[index]!
    if (child.type !== 'text') {
      transformNode(child, quotes, declarations, context, following[index]!)
      index++
      continue
    }
    const parts: string[] = []
    let end = index
    while (end < children.length && children[end]!.type === 'text') {
      parts.push((children[end] as Extract<Node, { type: 'text' }>).value)
      end++
    }
    if (end === index + 1) {
      transformNode(child, quotes, declarations, context, following[index]!)
      index = end
      continue
    }
    const joined = parts.join('')
    const mask: UrlMask = { ranges: urlRanges(joined), offset: 0, cursor: 0 }
    const source: number[] = []
    let offset = 0
    for (let at = 0; at < parts.length - 1; at++) {
      offset += parts[at]!.length
      source.push(offset)
    }
    const boundaries: TextBoundaryMap = { source, output: [], cursor: 0 }
    const value = prosePunctuation(joined, quotes, context, following[end - 1]!, mask, boundaries)
    let start = 0
    for (let at = index; at < end; at++) {
      const finish = at === end - 1 ? value.length : boundaries.output[at - index]!
      const text = children[at] as Extract<Node, { type: 'text' }>
      text.value = value.slice(start, finish)
      transformSlots(text, quotes, declarations)
      start = finish
    }
    index = end
  }
}

function boundaryAfter(node: Node, context: QuoteContext): void {
  if (node.type === 'comment' && node.form === 'braced') return
  context.convertedOpener = false
  if (node.type === 'non_breaking_space') {
    context.previous = ' '
    return
  }
  if (node.type === 'soft_break' || node.type === 'hard_break') {
    context.previous = ' '
    return
  }
  if (node.type === 'smart_punctuation' &&
    (node.kind === 'left_double_quote' || node.kind === 'left_single_quote')) {
    context.previous = lastCharacter(node.glyph)
    context.convertedOpener = true
    return
  }
  context.previous = NODE
}

function transformNode(node: Node, quotes: Quotes, declarations: DocumentNode['extensions'],
  context: QuoteContext, following = '', mask?: UrlMask): void {
  if (node.type === 'text') node.value = prosePunctuation(node.value, quotes, context, following, mask)
  else boundaryAfter(node, context)
  transformSlots(node, quotes, declarations)
}

function transformSlots(node: Node, quotes: Quotes, declarations: DocumentNode['extensions']): void {
  forEachSlot(node, (children) => transformChildren(children, quotes, declarations), undefined, declarations ?? [])
}

/** C2-T-061: returns literal punctuation in a fresh tree without changing the caller's document. */
export function smartTypographyTree(document: DocumentNode, options: TreeTypographyOptions = {}): DocumentNode {
  if (options === null || typeof options !== 'object' || Array.isArray(options) ||
    Object.keys(options).some((key) => key !== 'locale' && key !== 'extensions') ||
    (options.locale !== undefined && typeof options.locale !== 'string')) {
    throw new CarveOptionError('locale', 'expected a string')
  }
  validateTree(document, undefined, undefined, options.extensions ?? [])
  const copy = cloneTree(document)
  transformNode(copy, quoteGlyphsForLocale(options.locale ?? 'en'), copy.extensions,
    { previous: '', convertedOpener: false })
  return copy
}
