import { cloneTree, forEachSlot, type DocumentNode, type Node } from './ast.ts'
import { CarveOptionError } from './options.ts'
import { validateTree } from './ast-validate.ts'
import { codePointBefore, isAsciiDigit, isBoundarySpace, isWordCharacter, NO_CHARACTER } from './unicode.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { CHARACTER_CLASSES, CLASS_QUOTE_OPENS_AFTER } from './inline-tables.ts'
import { quoteGlyphsForLocale, type QuoteCharacters } from './typography-locales.ts'

export interface TreeTypographyOptions {
  locale?: string
  extensions?: readonly ExtensionDefinition[]
}

type Quotes = QuoteCharacters
interface QuoteContext { previous: string, convertedOpener: boolean }
const START: QuoteContext = { previous: '', convertedOpener: false }
const AFTER_ATOM: QuoteContext = { previous: '⟂', convertedOpener: false }
const AFTER_BREAK: QuoteContext = { previous: ' ', convertedOpener: false }

function quoteOpens(context: QuoteContext): boolean {
  const code = context.previous.codePointAt(0) ?? NO_CHARACTER
  return isBoundarySpace(code) || (code >= 0 && code < 128 && (CHARACTER_CLASSES[code]! & CLASS_QUOTE_OPENS_AFTER) !== 0) ||
    context.previous === '“' || context.previous === '‘' || context.convertedOpener
}

function dashGlyphs(length: number): string {
  if (length % 3 === 0) return '—'.repeat(length / 3)
  if (length % 2 === 0) return '–'.repeat(length / 2)
  return '—' + dashGlyphs(length - 3)
}

function quoteGlyph(mark: string, context: QuoteContext, next: string, quotes: Quotes): [string, boolean] {
  const before = context.previous.codePointAt(0) ?? NO_CHARACTER
  const after = next.codePointAt(0) ?? NO_CHARACTER
  if (mark === "'" && (isAsciiDigit(after) || (isWordCharacter(before) && isWordCharacter(after)))) return ['’', false]
  const opens = quoteOpens(context)
  return [mark === '"' ? quotes[opens ? 0 : 1]! : quotes[opens ? 2 : 3]!, opens]
}

const TOKENS = /https?:\/\/[^\s"'<>]+|www\.[^\s"'<>]+|["']|-{2,}|\.{3}/gu

function replacement(token: string): string {
  if (token[0] === '-') return dashGlyphs(token.length)
  if (token === '...') return '…'
  if ((token.startsWith('http://') || token.startsWith('https://') || token.startsWith('www.')) && !/[?#]/u.test(token)) {
    return token.replace(/\.{3}$/u, '…')
  }
  return token
}

function lastCharacter(value: string): string {
  return String.fromCodePoint(codePointBefore(value, value.length))
}

function prosePunctuation(value: string, quotes: Quotes, initial: QuoteContext, following: string):
  { value: string, context: QuoteContext } {
  let output = ''
  let context = initial
  let end = 0
  for (const match of value.matchAll(TOKENS)) {
    const start = match.index
    const between = value.slice(end, start)
    output += between
    if (between.length > 0) context = { previous: lastCharacter(between), convertedOpener: false }
    const token = match[0]
    end = start + token.length
    const next = end < value.length ? String.fromCodePoint(value.codePointAt(end)!) : following
    const [glyph, opened] = token === '"' || token === "'"
      ? quoteGlyph(token, context, next, quotes) : [replacement(token), false]
    output += glyph
    context = { previous: lastCharacter(glyph), convertedOpener: opened }
  }
  const tail = value.slice(end)
  return { value: output + tail,
    context: tail.length > 0 ? { previous: lastCharacter(tail), convertedOpener: false } : context }
}

function transformChildren(children: readonly Node[], quotes: Quotes, declarations: DocumentNode['extensions']): void {
  const following = new Array<string>(children.length)
  let next = ''
  for (let index = children.length - 1; index >= 0; index--) {
    following[index] = next
    const child = children[index]!
    if (child.type === 'comment') continue
    if (child.type === 'text' && child.value.length === 0) continue
    next = child.type === 'text' ? String.fromCodePoint(child.value.codePointAt(0)!) : ''
  }
  let context = START
  for (let index = 0; index < children.length; index++) {
    context = transformNode(children[index]!, quotes, declarations, context, following[index]!)
  }
}

function boundaryAfter(node: Node, initial: QuoteContext): QuoteContext {
  if (node.type === 'comment') return initial
  if (node.type === 'soft_break' || node.type === 'hard_break') return AFTER_BREAK
  if (node.type === 'smart_punctuation' &&
    (node.kind === 'left_double_quote' || node.kind === 'left_single_quote')) {
    return { previous: lastCharacter(node.glyph), convertedOpener: true }
  }
  return AFTER_ATOM
}

function transformNode(node: Node, quotes: Quotes, declarations: DocumentNode['extensions'],
  initial: QuoteContext = START, following = ''): QuoteContext {
  let context = boundaryAfter(node, initial)
  if (node.type === 'text') {
    const result = prosePunctuation(node.value, quotes, initial, following)
    node.value = result.value
    context = result.context
  }
  forEachSlot(node, (children) => transformChildren(children, quotes, declarations), undefined, declarations ?? [])
  return context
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
  transformNode(copy, quoteGlyphsForLocale(options.locale ?? 'en'), copy.extensions)
  return copy
}
