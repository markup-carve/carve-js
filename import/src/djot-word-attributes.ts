import type { Pos } from '@djot/djot'

type Positions = (node: object) => Pos | undefined

/**
 * `linkText`: 0.1.17 keeps an unescaped `]` inside the word in link text.
 * `noteStart`: the children open a note body.
 */
interface WordContext { input: string, positions: Positions, linkText: boolean, noteStart: boolean }

/**
 * carve#2848: an attribute on a word takes the 0.1.17 word, which djot.js splits at escapes and runs over brackets.
 * `positioned` parses the same input with source positions (undefined when the tree has them); it runs only when needed.
 */
export function repairDjotWordAttributes(roots: unknown[], input: string, positioned: (() => unknown[]) | undefined): void {
  const parents = wordParents(roots)
  if (parents.length === 0) return
  // Before any repair: the parallel walk needs both trees in the same shape.
  const escaped = input.includes('\\')
  const positions: Positions = positioned === undefined
    ? node => Reflect.get(node, 'pos') as Pos | undefined
    : parents.some(([node]) => escaped && escapeMatters(node) || emphasisMatters(node)) ? positionsOf(roots, positioned) : () => undefined
  for (const [node, linkText, noteStart] of parents) {
    repairWordChildren(Reflect.get(node, 'children') as Record<string, unknown>[], { input, positions, linkText, noteStart })
  }
}

/** Nodes whose children hold an attributed word, each with whether it sits in link text and opens a note body. */
function wordParents(roots: unknown[]): Array<[object, boolean, boolean]> {
  const parents: Array<[object, boolean, boolean]> = []
  const pending: Array<[unknown, boolean, boolean]> = roots.map(root => [root, false, false])
  while (pending.length > 0) {
    const [node, outer, noteStart] = pending.pop()!
    if (node === null || typeof node !== 'object') continue
    const children: unknown = Reflect.get(node, 'children')
    if (!Array.isArray(children)) continue
    const linkText = outer || Reflect.get(node, 'tag') === 'link'
    if (hasWordCandidate(children as Record<string, unknown>[])) parents.push([node, linkText, noteStart])
    const note = Reflect.get(node, 'tag') === 'footnote'
    for (let index = children.length - 1; index >= 0; index--) {
      const child: unknown = children[index]
      if (child !== null && typeof child === 'object' && 'children' in child) pending.push([child, linkText, note && index === 0])
    }
  }
  return parents
}

/** Only a piece opening with whitespace, a word stop or a brace walks differently when escaped. */
function escapeMatters(parent: object): boolean {
  const children = Reflect.get(parent, 'children') as Record<string, unknown>[]
  return children.some(child => child.tag === 'str' && typeof child.text === 'string' && /^[\s"'[\]`>|{}*_~^]/u.test(child.text))
}

/** An attributed `str` whose word can reach an emphasis sibling, which the walk reads from source. */
function emphasisMatters(parent: object): boolean {
  const children = Reflect.get(parent, 'children') as Record<string, unknown>[]
  for (let index = 0; index < children.length; index++) {
    const child = children[index]!
    if (child.tag !== 'str' || child.attributes === undefined) continue
    let before = index - 1
    while (before >= 0 && plainStr(children[before]!) && !/\s/u.test(children[before]!.text as string)) before--
    if (before >= 0 && emphasis(children[before]!)) return true
  }
  return false
}

/** An attributed `str` right after text, or one holding a character that can end its word. */
function hasWordCandidate(children: Record<string, unknown>[]): boolean {
  for (let index = 0; index < children.length; index++) {
    const child = children[index]!
    if (child.tag !== 'str' || child.attributes === undefined || typeof child.text !== 'string') continue
    const previous = children[index - 1]
    if (previous?.tag === 'str' && /\S$/u.test(previous.text as string) || previous !== undefined && emphasis(previous)) return true
    if (/["'[\]`>|{}*_~^]/u.test(child.text)) return true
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
  const out: Record<string, unknown>[] = []
  for (const current of children) {
    if (current.tag === 'str' && typeof current.text === 'string' && current.attributes !== undefined) repairWord(out, current, context)
    out.push(current)
  }
  children.length = out.length
  for (let index = 0; index < out.length; index++) children[index] = out[index]!
}

/** A run piece: a plain `str`, or an emphasis read from source (`emphasis`), which joins the word only whole. */
interface RunPiece { node: Record<string, unknown>, text: string, emphasis: boolean }

/** `current`, an attributed `str`, takes its 0.1.17 word: a suffix of the run before it plus its own text, cut at the word start. */
function repairWord(out: Record<string, unknown>[], current: Record<string, unknown>, context: WordContext): void {
  const text = current.text as string
  const { run, chars, escapes } = wordChars(out, current, context)
  const runLength = chars.length - text.length
  const own = noWordBefore(chars, escapes) ? chars.length : wordBegin(chars, chars.length, escapes, context.linkText)
  // No word of its own (0.1.17 leaves the attribute as text): the attributed text stays whole, as before carve-js#5960.
  const begin = own < chars.length
    ? own
    : Math.max(Math.min(wordBegin(chars, runLength, escapes, context.linkText), runLength), afterEmphasis(run))
  if (begin > runLength) splitAttributedText(out, current, begin - runLength)
  else if (begin < runLength) takeRunSuffix(out, run, runLength - wholeEmphasis(run, begin), current, context)
}

/** The run before `current` and the characters of run and word, with the positions 0.1.17 reads as escaped. */
function wordChars(out: Record<string, unknown>[], current: Record<string, unknown>, context: WordContext):
  { run: RunPiece[], chars: string, escapes: Set<number> } {
  const run: RunPiece[] = []
  let first = out.length
  for (; first > 0; first--) {
    const node = out[first - 1]!
    const source = emphasis(node) ? emphasisSource(node, context) : undefined
    if (source === undefined && !plainStr(node)) break
    run.push({ node, text: source ?? node.text as string, emphasis: source !== undefined })
  }
  run.reverse()
  let chars = ''
  const escapes = new Set<number>()
  for (const piece of [...run, { node: current, text: current.text as string, emphasis: false }]) {
    if (piece.emphasis) {
      chars += unescapeInto(piece, chars.length, escapes)
      continue
    }
    const located = context.positions(piece.node)
    if (located !== undefined && escapedAt(context.input, located.start.offset)) escapes.add(chars.length)
    chars += piece.text
  }
  // 0.1.17 escapes a `|` that opens a continuation line or a note body, so it stays in the word.
  if (chars[0] === '|' && (first > 0 ? out[first - 1]!.tag === 'soft_break' : context.noteStart)) escapes.add(0)
  return { run, chars, escapes }
}

function emphasis(node: Record<string, unknown>): boolean {
  return node.tag === 'strong' || node.tag === 'emph' || node.tag === 'superscript' || node.tag === 'subscript'
}

/** The emphasis as written, delimiters included; undefined without positions. */
function emphasisSource(node: Record<string, unknown>, context: WordContext): string | undefined {
  const pos = context.positions(node)
  return pos === undefined ? undefined : context.input.slice(pos.start.offset, pos.end.offset + 1)
}

/** Replaces the piece's source text with its characters and records each escaped one at its index after `offset`. */
function unescapeInto(piece: RunPiece, offset: number, escapes: Set<number>): string {
  let text = ''
  for (let at = 0; at < piece.text.length; at++) {
    if (piece.text[at] === '\\' && /[!-/:-@[-`{-~]/u.test(piece.text[at + 1] ?? '')) {
      escapes.add(offset + text.length)
      at++
    }
    text += piece.text[at]!
  }
  piece.text = text
  return text
}

/** A word start inside an emphasis moves past it: 0.1.17 breaks the emphasis there, the tree keeps it. */
function wholeEmphasis(run: RunPiece[], begin: number): number {
  let at = 0
  for (const piece of run) {
    const end = at + piece.text.length
    if (piece.emphasis && begin > at && begin < end) return end
    at = end
  }
  return begin
}

/** Where the run's last emphasis ends, 0 without one. */
function afterEmphasis(run: RunPiece[]): number {
  let at = 0
  let end = 0
  for (const piece of run) {
    at += piece.text.length
    if (piece.emphasis) end = at
  }
  return end
}

function takeRunSuffix(out: Record<string, unknown>[], run: RunPiece[], taken: number, current: Record<string, unknown>,
  context: WordContext): void {
  const word: Record<string, unknown>[] = [{ tag: 'str', text: current.text }]
  let start: Pos['start'] | undefined
  while (taken > 0) {
    const piece = run.pop()!
    if (piece.emphasis) {
      taken -= piece.text.length
      start = context.positions(piece.node)?.start
      word.unshift(piece.node)
      out.pop()
      continue
    }
    const { node, text: previous } = piece
    const suffix = previous.slice(Math.max(0, previous.length - taken))
    taken -= suffix.length
    const pos = node.pos as Pos | undefined
    if (pos !== undefined) start = suffixStart(pos, suffix.length, suffix === previous && escapedAt(context.input, pos.start.offset))
    word.unshift({ tag: 'str', text: suffix })
    node.text = previous.slice(0, previous.length - suffix.length)
    if (node.text === '') out.pop()
  }
  toWordSpan(current, word, start)
}

/** 0.1.17 attributes no word when the character before `{` is an unescaped `` ` ``, `*`, `_`, `~`, `^`, `]` or `>`. */
function noWordBefore(chars: string, escapes: ReadonlySet<number>): boolean {
  const last = chars.length - 1
  return !escapes.has(last) && /[`*_~^\]>]/u.test(chars[last] ?? '')
}

/** The attributed text's own prefix before the word stays plain text. */
function splitAttributedText(out: Record<string, unknown>[], current: Record<string, unknown>, cut: number): void {
  const text = current.text as string
  const pos = current.pos as Pos | undefined
  const start = pos === undefined ? undefined : suffixStart(pos, text.length - cut, false)
  const prefix: Record<string, unknown> = { tag: 'str', text: text.slice(0, cut) }
  if (pos !== undefined && start !== undefined) {
    prefix.pos = { start: pos.start, end: { ...start, col: start.col - 1, offset: start.offset - 1 } }
  }
  out.push(prefix)
  toWordSpan(current, [{ tag: 'str', text: text.slice(cut) }], start)
}

function toWordSpan(current: Record<string, unknown>, word: Record<string, unknown>[], start: Pos['start'] | undefined): void {
  current.tag = 'span'
  current.children = mergeStrs(word)
  const pos = current.pos as Pos | undefined
  if (pos !== undefined && start !== undefined) current.pos = { ...pos, start }
  Reflect.deleteProperty(current, 'text')
}

function mergeStrs(nodes: Record<string, unknown>[]): Record<string, unknown>[] {
  const merged: Record<string, unknown>[] = []
  for (const node of nodes) {
    const last = merged.at(-1)
    if (node.tag === 'str' && last?.tag === 'str') last.text = (last.text as string) + (node.text as string)
    else merged.push(node.tag === 'str' ? { tag: 'str', text: node.text } : node)
  }
  return merged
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
