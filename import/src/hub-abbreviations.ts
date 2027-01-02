// Abbreviation uses through the hub: authored `abbr` pairs, the paragraphs that hold definitions, and resolving and
// reconciling the abbreviations of the imported tree.
import { type Event, type Token } from 'micromark-util-types'
import { type DocumentNode, writeWithDiagnostics } from '../../src/index.ts'
import { type AbbreviationNode, childNodes, isInlineParent, type Node } from '../../src/ast.ts'
import { applyAbbreviations } from '../../src/ast-abbreviations.ts'
import { type TreeContext } from '../../src/ast-inline.ts'
import { derivedTextBudget } from '../../src/derived-text.ts'
import { utf8Length } from '../../src/positions.ts'
import { type ImportResult } from './kit.ts'
import { defaultTreeAdapter, type DefaultTreeAdapterTypes as Html, parseFragment as parseHtmlFragment } from 'parse5'
import type { AbbreviationParagraph, HubConstruct, Sink } from './hub-sink.ts'
import { append } from '../../src/append.ts'

/** An abbr tag is semantic only when its matching tag is in the same inline parent. */
function rawAbbrTag(node: Html.ChildNode): { kind: 'open' | 'close', value: string } | undefined {
  if (!defaultTreeAdapter.isElementNode(node) || node.tagName !== 'span' ||
    !node.attrs.some(entry => entry.name === 'data-carve-raw' && entry.value === 'html') || node.childNodes.length !== 1) return
  const text = node.childNodes[0]
  if (text === undefined || !defaultTreeAdapter.isTextNode(text)) return
  if (/^<abbr(?:\s|>)/iu.test(text.value) && text.value.endsWith('>')) {
    const fragment = parseHtmlFragment(text.value)
    const element = fragment.childNodes[0]
    if (fragment.childNodes.length === 1 && element !== undefined && defaultTreeAdapter.isElementNode(element) &&
      element.tagName === 'abbr' && element.childNodes.length === 0) return { kind: 'open', value: text.value }
  }
  return /^<\/abbr\s*>$/iu.test(text.value) ? { kind: 'close', value: text.value } : undefined
}

/** Tie authored HTML token ranges to their raw carrier spans before pairing changes the DOM. */
function abbrConstructs(nodes: readonly Html.ChildNode[], input: string, constructs: readonly HubConstruct[]):
  WeakMap<Html.ChildNode, HubConstruct> {
  const records = new Map<string, HubConstruct[]>()
  for (const entry of constructs) {
    if (entry.construct !== 'htmlText') continue
    const value = input.slice(entry.start, entry.end)
    if (!/^<\/?abbr(?:\s|>)/iu.test(value)) continue
    const queue = records.get(value) ?? []
    queue.push(entry)
    records.set(value, queue)
  }
  const matched = new WeakMap<Html.ChildNode, HubConstruct>()
  const pending = [...nodes].reverse()
  while (pending.length > 0) {
    const node = pending.pop()!
    if (!defaultTreeAdapter.isElementNode(node)) continue
    const tag = rawAbbrTag(node)
    const entry = tag === undefined ? undefined : records.get(tag.value)?.shift()
    if (entry !== undefined) matched.set(node, entry)
    append(pending, node.childNodes.slice().reverse())
  }
  return matched
}

function mergeAbbrConstructs(
  opener: Html.ChildNode, closer: Html.ChildNode,
  constructs: Sink['constructs'], matched: WeakMap<Html.ChildNode, HubConstruct> | undefined,
): void {
  if (constructs === undefined || matched === undefined) return
  const first = matched.get(opener)
  const last = matched.get(closer)
  if (first === undefined || last === undefined) return
  first.node = 'span'
  first.end = last.end
  const at = constructs.indexOf(last)
  if (at >= 0) constructs.splice(at, 1)
}

function abbrPairs(children: readonly Html.ChildNode[]): Set<number> {
  const openers: number[] = []
  const paired = new Set<number>()
  for (let at = 0; at < children.length; at++) {
    const kind = rawAbbrTag(children[at]!)?.kind
    if (kind === 'open') openers.push(at)
    else if (kind === 'close' && openers.length > 0) paired.add(openers.pop()!)
  }
  return paired
}

interface AbbrFrame { opener: Html.ChildNode, children: Html.ChildNode[] }

function closeAbbrFrame(
  frame: AbbrFrame, closer: Html.ChildNode, constructs: Sink['constructs'],
  matched: WeakMap<Html.ChildNode, HubConstruct> | undefined,
): Html.ChildNode[] {
  const tag = rawAbbrTag(frame.opener)
  const element = tag === undefined ? undefined : parseHtmlFragment(`${tag.value}</abbr>`).childNodes[0]
  if (element === undefined || !defaultTreeAdapter.isElementNode(element)) {
    return [frame.opener, ...frame.children, closer]
  }
  element.childNodes = frame.children
  for (const child of frame.children) child.parentNode = element
  mergeAbbrConstructs(frame.opener, closer, constructs, matched)
  return [element]
}

function pairAbbrs(
  parent: Html.Element, constructs: Sink['constructs'], matched: WeakMap<Html.ChildNode, HubConstruct> | undefined,
): void {
  const children = parent.childNodes
  const paired = abbrPairs(children)
  if (paired.size === 0) return
  const frames: AbbrFrame[] = []
  const output: Html.ChildNode[] = []
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    const kind = rawAbbrTag(child)?.kind
    if (kind === 'open' && paired.has(at)) {
      frames.push({ opener: child, children: [] })
      continue
    }
    const values = kind === 'close' && frames.length > 0
      ? closeAbbrFrame(frames.pop()!, child, constructs, matched) : [child]
    const destination = frames.length > 0 ? frames[frames.length - 1]!.children : output
    for (const value of values) destination.push(value)
  }
  parent.childNodes = output
  for (const child of output) child.parentNode = parent
}

export function restoreGfmAbbrPairs(nodes: Html.ChildNode[], input: string, constructs: Sink['constructs']): void {
  const matched = constructs === undefined ? undefined : abbrConstructs(nodes, input, constructs)
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    pairAbbrs(node, constructs, matched)
    append(pending, node.childNodes)
  }
}

/** Keep the source escape evidence of definition-shaped lines before micromark decodes it. */
interface FoldedCodeSpan { start: number, end: number, source: string }

function codeSpanPart(kind: string, token: Token, input: string, lineStart: boolean): string | undefined {
  if (kind !== 'enter') return undefined
  if (token.type === 'codeTextData' || token.type === 'codeTextPadding') {
    const value = input.slice(token.start.offset, token.end.offset)
    return lineStart ? value.replace(/^[ \t]+/u, '') : value
  }
  return token.type === 'lineEnding' ? ' ' : undefined
}

function codeSpanLineEndings(events: readonly Event[], input: string): FoldedCodeSpan[] {
  const spans: FoldedCodeSpan[] = []
  let current: { start: number, end: number, fence: string, parts: string[], lineEnded: boolean } | undefined
  for (const [kind, token] of events) {
    if (kind === 'enter' && token.type === 'codeText') {
      const start = token.start.offset
      const end = token.end.offset
      if (!/[\r\n]/u.test(input.slice(start, end))) continue
      const fence = /^`+/u.exec(input.slice(start, end))?.[0] ?? '`'
      current = { start, end, fence, parts: [], lineEnded: false }
      continue
    }
    if (current === undefined) continue
    if (kind === 'exit' && token.type === 'codeText') {
      spans.push({ start: current.start, end: current.end,
        source: `${current.fence}${current.parts.join('')}${current.fence}` })
      current = undefined
      continue
    }
    const part = codeSpanPart(kind, token, input, current.lineEnded)
    if (part === undefined) continue
    current.lineEnded = kind === 'enter' && token.type === 'lineEnding'
    current.parts.push(part)
  }
  return spans
}

function paragraphWithFoldedCode(input: string, start: number, end: number, spans: readonly FoldedCodeSpan[],
  cursor: { at: number }): string {
  while (cursor.at < spans.length && spans[cursor.at]!.end <= start) cursor.at++
  let at = start
  let result = ''
  for (let i = cursor.at; i < spans.length && spans[i]!.start < end; i++) {
    const code = spans[i]!
    result += input.slice(at, code.start) + code.source
    at = code.end
  }
  return result + input.slice(at, end)
}

/** The input range of each paragraph line; a folded code span holds no line break. */
function paragraphLineOffsets(input: string, start: number, end: number, spans: readonly FoldedCodeSpan[],
  from: number): [number, number][] {
  const offsets: [number, number][] = []
  let lineStart = start
  let span = from
  for (let at = start; at < end; at++) {
    while (span < spans.length && spans[span]!.end <= at) span++
    if (span < spans.length && spans[span]!.start <= at) { at = spans[span]!.end - 1; continue }
    const char = input[at]
    if (char !== '\n' && char !== '\r') continue
    offsets.push([lineStart, at])
    if (char === '\r' && input[at + 1] === '\n') at++
    lineStart = at + 1
  }
  offsets.push([lineStart, end])
  return offsets
}

export function abbreviationParagraphs(events: readonly Event[], input: string): AbbreviationParagraph[] {
  const found: AbbreviationParagraph[] = []
  const spans = codeSpanLineEndings(events, input)
  const cursor = { at: 0 }
  for (const [kind, token] of events) {
    if (kind !== 'enter' || token.type !== 'paragraph') continue
    const source = paragraphWithFoldedCode(input, token.start.offset, token.end.offset, spans, cursor)
    let offsets: [number, number][] | undefined
    const lines = source.split(/\r\n?|\n/u).map((line, index) => {
      const content = line.replace(/^(?:[ \t]*>[ \t]?)*[ \t]*/u, '')
      const match = /^(\\)?(\*\[[^\]\r\n]+\]:[^\r\n]*)$/u.exec(content)
      if (match === null) return undefined
      const raw = match[2]!.trimEnd()
      offsets ??= paragraphLineOffsets(input, token.start.offset, token.end.offset, spans, cursor.at)
      const [start, end] = offsets[index]!
      return { value: decodedGfmText(raw), raw, authored: match[1] === undefined, start, end }
    })
    if (lines.some(line => line !== undefined)) found.push({ lines })
  }
  return found
}

/** Decode character references as the HTML bridge does, without treating source angle brackets as elements. */
function decodedGfmText(value: string): string {
  const escaped = value.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const span = parseHtmlFragment(`<span>${escaped}</span>`).childNodes[0]
  return span !== undefined && defaultTreeAdapter.isElementNode(span)
    ? span.childNodes.filter(defaultTreeAdapter.isTextNode).map(node => node.value).join('') : value
}

function abbreviationScope(children: readonly Node[], inherited: Map<string, string>): Map<string, string> {
  let terms: Map<string, string> | undefined
  for (const child of children) {
    if (child.type !== 'abbreviation_def') continue
    terms ??= new Map()
    if (!terms.has(child.key)) terms.set(child.key, child.expansion)
  }
  if (terms === undefined) return inherited
  for (const [key, expansion] of inherited) if (!terms.has(key)) terms.set(key, expansion)
  return terms
}

function resolveAbbreviationsInNode(node: Node, inherited: Map<string, string>, ctx: TreeContext): void {
  if (isInlineParent(node)) {
    ctx.abbreviations = inherited
    if (inherited.size > 0) applyAbbreviations(ctx, node.children)
    return
  }
  const children = childNodes(node)
  if (children.length === 0) return
  const terms = abbreviationScope(children, inherited)
  for (const child of children) resolveAbbreviationsInNode(child, terms, ctx)
}

/** Resolve authored definitions before the HTML importer writes the tree. */
export function resolveImportedAbbreviations(children: DocumentNode['children'], sink: Sink): Map<AbbreviationNode, string> {
  const imported = new Map<AbbreviationNode, string>()
  if (sink.abbreviationParagraphs?.some(entry => entry.lines.some(line => line?.authored === true)) !== true) return imported
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const ctx = {
    src: '', positions: false, abbreviations: new Map() as ReadonlyMap<string, string>,
    abbreviationBytesLeft: derivedTextBudget(document, undefined),
    abbreviationCosts: new Map<string, number>(), importedAbbreviations: imported, atoms: new Map(), resolvable: false,
  } as TreeContext
  resolveAbbreviationsInNode(document, new Map(), ctx)
  return imported
}

/** A source longer than the fixed minimum can fund expansions omitted by the provisional write. */
export function reconcileImportedAbbreviations(result: ImportResult, imported: Map<AbbreviationNode, string>): ImportResult {
  if (imported.size === 0) return result
  let bytesLeft = derivedTextBudget(result.tree, result.source)
  let changed = false
  for (const [node, expansion] of imported) {
    const cost = utf8Length(expansion)
    const value = cost <= bytesLeft ? expansion : undefined
    if (value !== undefined) bytesLeft -= cost
    if (node.expansion === value) continue
    if (value === undefined) delete node.expansion
    else node.expansion = value
    changed = true
  }
  if (!changed) return result
  const rewritten = writeWithDiagnostics(result.tree)
  return { ...result, source: rewritten.source, diagnostics: [
    ...result.diagnostics.filter(entry => entry.code !== 'field-unspellable'),
    ...rewritten.diagnostics.filter(entry => entry.code === 'field-unspellable'),
  ] }
}
