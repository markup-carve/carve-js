// The items the BBCode reader makes, and the tag tables both BBCode writers read.

export interface Tag {
  kind: 'tag'
  name: string
  value: string | undefined
  children: Item[]
  start: number
  end: number
  mappedFromInline?: true
}
export type Item = string | Tag
export const MAX_LIST_START = 999_999_999

export const BLOCK = new Set(['quote', 'code', 'list', 'hr', 'table', 'spoiler', 'center', 'left', 'right'])
export const INLINE: Record<string, string> = { b: 'strong', i: 'em', u: 'u', s: 's', strike: 'del', sup: 'sup', sub: 'sub' }

/** A size parameter is not an image description. The 0.1 importer wrote an empty alt for it. */
export function imageAlt(value: string | undefined): string | undefined {
  if (value === undefined) return value
  let at = 0
  while (isDigit(value.charCodeAt(at))) at++
  if (at === 0 || (value[at] !== 'x' && value[at] !== 'X')) return value
  at++
  const height = at
  while (isDigit(value.charCodeAt(at))) at++
  return at > height && at === value.length ? undefined : value
}

function isDigit(code: number): boolean { return code >= 48 && code <= 57 }

export function plainText(items: Item[]): string {
  return items.map(item => typeof item === 'string' ? item : plainText(item.children)).join('')
}

/** A noparse run is literal text, including the blank lines that split paragraphs. */
export function paragraphItem(item: Item): Item {
  if (!isTag(item, 'noparse')) return item
  const only = item.children.length === 1 ? item.children[0] : undefined
  if (typeof only === 'string' && !only.includes('\n')) return item
  return plainText(item.children)
}

export function isTag(item: Item, ...names: string[]): item is Tag {
  return typeof item !== 'string' && names.includes(item.name)
}

/** A paragraph break in BBCode text: a blank line and the whitespace after it. */
export const PARAGRAPH_BREAK = /\n[ \t]*\n\s*/u
const BLANK_LINE = /\n[ \t]*\n/u

/** A list item of one paragraph is written bare, as a tight list writes it (C2-M-033). */
export function itemHasBlocks(items: Item[]): boolean {
  return items.some(item => typeof item === 'string' ? BLANK_LINE.test(item.trim()) : BLOCK.has(item.name))
}

/** A cell holding a block tag keeps its blocks (C2-A-091); the writer reports what a pipe table cannot spell. */
export function cellHasBlocks(items: Item[]): boolean {
  return items.some(item => typeof item !== 'string' && BLOCK.has(item.name))
}

/** A leading `=` would make the fence a raw block (`[code= =html]`), so it is cut, as in 0.1. */
export function codeLanguage(tag: Tag): string | undefined {
  return tag.value?.trim().toLowerCase().replace(/^=+/u, '').trimStart()
}

export function codeValue(tag: Tag): string {
  return plainText(tag.children).replace(/^\n/u, '')
}
