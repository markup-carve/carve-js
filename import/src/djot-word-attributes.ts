import type { Pos } from '@djot/djot'

type Positions = (node: object) => Pos | undefined

/** `linkText`: 0.1.17 keeps an unescaped `]` inside the word in link text. */
interface WordContext { input: string, positions: Positions, linkText: boolean }

/**
 * carve#2848: an attribute on a word includes escaped characters before djot.js split it into strings.
 * `positioned` parses the same input with source positions (undefined when the tree has them); it runs only when needed.
 */
export function repairDjotWordAttributes(roots: unknown[], input: string, positioned: (() => unknown[]) | undefined): void {
  const parents = wordParents(roots)
  if (parents.length === 0) return
  // Before any repair: the parallel walk needs both trees in the same shape.
  const positions: Positions = positioned === undefined
    ? node => Reflect.get(node, 'pos') as Pos | undefined
    : parents.some(([node]) => escapeMatters(node)) ? positionsOf(roots, positioned) : () => undefined
  for (const [node, linkText] of parents) {
    repairWordChildren(Reflect.get(node, 'children') as Record<string, unknown>[], { input, positions, linkText })
  }
}

/** Nodes whose children hold an attributed word, each with whether it sits in link text. */
function wordParents(roots: unknown[]): Array<[object, boolean]> {
  const parents: Array<[object, boolean]> = []
  const pending: Array<[unknown, boolean]> = roots.map(root => [root, false])
  while (pending.length > 0) {
    const [node, outer] = pending.pop()!
    if (node === null || typeof node !== 'object') continue
    const children: unknown = Reflect.get(node, 'children')
    if (!Array.isArray(children)) continue
    const linkText = outer || Reflect.get(node, 'tag') === 'link'
    if (hasWordCandidate(children as Record<string, unknown>[])) parents.push([node, linkText])
    for (let index = children.length - 1; index >= 0; index--) {
      const child: unknown = children[index]
      if (child !== null && typeof child === 'object' && 'children' in child) pending.push([child, linkText])
    }
  }
  return parents
}

/** Only a run piece opening with whitespace, a word stop or a brace walks differently when escaped. */
function escapeMatters(parent: object): boolean {
  const children = Reflect.get(parent, 'children') as Record<string, unknown>[]
  return children.some(child => plainStr(child) && /^[\s"'[\]`>|{}]/u.test(child.text as string))
}

function hasWordCandidate(children: Record<string, unknown>[]): boolean {
  for (let index = 1; index < children.length; index++) {
    const child = children[index]!
    if (child.tag === 'str' && child.attributes !== undefined && children[index - 1]!.tag === 'str') return true
  }
  return false
}

/** Positions from a positioned parse walked in parallel (same parser, same shape). */
function positionsOf(roots: unknown[], positioned: () => unknown[]): Positions {
  const table = new WeakMap<object, Pos>()
  const twins = positioned()
  const pending: Array<[unknown, unknown]> = roots.map((root, index) => [root, twins[index]])
  while (pending.length > 0) {
    const [node, twin] = pending.pop()!
    if (node === null || typeof node !== 'object' || twin === null || typeof twin !== 'object') continue
    if (Reflect.get(node, 'tag') !== Reflect.get(twin, 'tag')) continue
    const pos = Reflect.get(twin, 'pos') as Pos | undefined
    if (pos !== undefined) table.set(node, pos)
    const children: unknown = Reflect.get(node, 'children')
    const twinChildren: unknown = Reflect.get(twin, 'children')
    if (!Array.isArray(children) || !Array.isArray(twinChildren) || children.length !== twinChildren.length) continue
    for (let index = 0; index < children.length; index++) pending.push([children[index], twinChildren[index]])
  }
  return node => table.get(node)
}

function repairWordChildren(children: Record<string, unknown>[], context: WordContext): void {
  let write = 0
  for (let read = 0; read < children.length; read++) {
    const current = children[read]!
    if (current.tag === 'str' && typeof current.text === 'string' && current.attributes !== undefined) {
      const restored = takeWordPrefix(children, write, current.text, context)
      if (restored.word !== current.text) {
        current.tag = 'span'
        current.children = [{ tag: 'str', text: restored.word }]
        const pos = current.pos as Pos | undefined
        if (pos !== undefined && restored.start !== undefined) current.pos = { ...pos, start: restored.start }
        Reflect.deleteProperty(current, 'text')
        write = restored.write
      }
    }
    children[write++] = current
  }
  children.length = write
}

function takeWordPrefix(children: Record<string, unknown>[], write: number, text: string, context: WordContext):
  { word: string, write: number, start?: Pos['start'] } {
  let first = write
  while (first > 0 && plainStr(children[first - 1]!)) first--
  const run = children.slice(first, write).map(node => ({ node, text: node.text as string }))
  let chars = ''
  const escapes = new Set<number>()
  for (const { node, text: piece } of run) {
    const located = context.positions(node)
    if (located !== undefined && escapedAt(context.input, located.start.offset)) escapes.add(chars.length)
    chars += piece
  }
  let taken = chars.length - Math.min(wordBegin(chars + text, chars.length, escapes, context.linkText), chars.length)
  let word = text
  let start: Pos['start'] | undefined
  while (taken > 0) {
    const { node, text: previous } = run.pop()!
    const suffix = previous.slice(Math.max(0, previous.length - taken))
    taken -= suffix.length
    const pos = node.pos as Pos | undefined
    if (pos !== undefined) start = suffixStart(pos, suffix.length, suffix === previous && escapedAt(context.input, pos.start.offset))
    word = suffix + word
    node.text = previous.slice(0, previous.length - suffix.length)
    if (node.text === '') write--
  }
  return { word, write, ...(start === undefined ? {} : { start }) }
}

function plainStr(node: Record<string, unknown>): boolean {
  return node.tag === 'str' && node.attributes === undefined && typeof node.text === 'string'
}

function suffixStart(pos: Pos, length: number, escaped: boolean): Pos['start'] {
  const shift = escaped ? 1 : 0
  return { ...pos.end, col: pos.end.col - length + 1 - shift, offset: pos.end.offset - length + 1 - shift }
}

/** 0.1.17: a word right after an unescaped `{` does not take a leading `+`, `-` or `=` (an edit-mark opener). */
function wordBegin(text: string, end: number, escapes: ReadonlySet<number>, linkText: boolean): number {
  const begin = wordStart(text, end, escapes, linkText)
  return begin > 0 && text[begin - 1] === '{' && !escapes.has(begin - 1) && /[+\-=]/u.test(text[begin] ?? '') ? begin + 1 : begin
}

/**
 * 0.1.17 word walk back from `end` (carve-js#5952): whitespace, an unescaped quote, bracket, backtick, `>`, `|`,
 * unpaired `}` or a `{` before anything but a letter, `.`, `#`, `%` or space ends the word. A `}` whose pair opens
 * that way or with an escaped `{` keeps the pair, the `}` alone when the pair holds whitespace; an unpaired `}`
 * after one of `+-=~^*_` stays with that character.
 */
function wordStart(text: string, end: number, escapes: ReadonlySet<number>, linkText: boolean): number {
  let at = end
  let openers: ReadonlyMap<number, number> | undefined
  while (at > 0) {
    const index = at - 1
    const char = text[index]!
    if (/\s/u.test(char)) break
    if (!escapes.has(index) && char === '}') {
      openers ??= braceOpeners(text, escapes)
      const before = closeBraceStart(text, index, openers, escapes)
      if (before === undefined) break
      at = before
      continue
    }
    if (!escapes.has(index) && endsWord(text, index, linkText)) break
    at--
  }
  return at
}

function endsWord(text: string, index: number, linkText: boolean): boolean {
  const char = text[index]!
  if (char === ']') return !linkText
  if (char === '{') return !literalBrace(text, index)
  return /["'[`>|]/u.test(char)
}

/** Where the word continues before an unescaped `}`, or undefined when the `}` ends it. */
function closeBraceStart(text: string, close: number, openers: ReadonlyMap<number, number>, escapes: ReadonlySet<number>):
  number | undefined {
  const open = openers.get(close)
  if (open !== undefined && (escapes.has(open) || literalBrace(text, open))) return /\s/u.test(text.slice(open, close)) ? close : open
  return close > 0 && '+-=~^*_'.includes(text[close - 1]!) ? close - 1 : undefined
}

/** Each unescaped `}` mapped to the `{` (escaped or not) it closes, in one pass. */
function braceOpeners(text: string, escapes: ReadonlySet<number>): ReadonlyMap<number, number> {
  const openers = new Map<number, number>()
  const stack: number[] = []
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '{') stack.push(at)
    else if (text[at] === '}' && !escapes.has(at) && stack.length > 0) openers.set(at, stack.pop()!)
  }
  return openers
}

function literalBrace(text: string, open: number): boolean {
  return /[.#% \tA-Za-z]/u.test(text[open + 1] ?? '')
}

function escapedAt(input: string, offset: number): boolean {
  let slashes = 0
  while (offset - slashes > 0 && input[offset - slashes - 1] === '\\') slashes++
  return slashes % 2 === 1
}
