// Producer-specific HTML cleanup before the generic importer reads semantic elements.
import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { attr, content, isBlank, isComment, isElement, isText } from './html-dom.ts'

type Parent = Html.ParentNode
type OrderedStyle = 'a' | 'A' | 'i' | 'I'
interface WordItem {
  key: string
  level: number
  marker: string
  tag: 'ol' | 'ul'
  style?: OrderedStyle
  delimiter?: '.' | ')'
  start?: number
}
interface ListFrame {
  list: Html.Element
  last: Html.Element | null
  key: string
  tag: 'ol' | 'ul'
  style: OrderedStyle | undefined
  delimiter: '.' | ')' | undefined
  next: number | undefined
}

function element(tag: string, children: Html.ChildNode[], start?: number): Html.Element {
  const attrs = start === undefined ? [] : [{ name: 'start', value: String(start) }]
  const node = defaultTreeAdapter.createElement(tag, html.NS.HTML, attrs)
  node.childNodes = children
  for (const child of children) child.parentNode = node
  return node
}

function replaceChildren(parent: Parent, children: Html.ChildNode[]): void {
  parent.childNodes = children
  for (const child of children) child.parentNode = parent
}

class CssSeparator {
  private depth = 0
  private quote: string | undefined
  private escaped = false

  endsAt(char: string): boolean {
    if (this.quote !== undefined) return this.insideQuote(char)
    if (char === '"' || char === "'") { this.quote = char; return false }
    if (char === '(') { this.depth++; return false }
    if (char === ')') { this.depth = Math.max(0, this.depth - 1); return false }
    return char === ';' && this.depth === 0
  }

  private insideQuote(char: string): boolean {
    if (this.escaped) { this.escaped = false; return false }
    if (char === '\\') { this.escaped = true; return false }
    if (char === this.quote) this.quote = undefined
    return false
  }
}

function declarationParts(style: string): string[] {
  const separator = new CssSeparator()
  const parts: string[] = []
  let start = 0
  for (let at = 0; at < style.length; at++) if (separator.endsAt(style[at] ?? '')) {
    parts.push(style.slice(start, at))
    start = at + 1
  }
  parts.push(style.slice(start))
  return parts
}

function declarations(style: string): Array<[string, string]> {
  return declarationParts(style).flatMap(part => {
    const colon = part.indexOf(':')
    return colon < 0 ? [] : [[part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]]
  })
}

function styleOf(node: Html.Element, key: string): string | undefined {
  return declarations(attr(node, 'style') ?? '').filter(([name]) => name === key).at(-1)?.[1]
}

function textOf(node: Html.ChildNode): string {
  if (isText(node)) return node.value
  return isElement(node) ? content(node).map(textOf).join('') : ''
}

function markerOf(node: Html.Element): string | undefined {
  const pending = [...content(node)]
  for (let child = pending.pop(); child !== undefined; child = pending.pop()) {
    if (!isElement(child)) continue
    if (styleOf(child, 'mso-list')?.toLowerCase() === 'ignore') return textOf(child).trim()
    pending.push(...content(child))
  }
  return undefined
}

const ROMAN = /^(?=[IVXLCDM]+$)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/i
const ROMAN_VALUES: Readonly<Record<string, number>> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }

function romanValue(marker: string): number {
  const letters = marker.toUpperCase().split('')
  return letters.reduce((total, letter, at) => {
    const value = ROMAN_VALUES[letter] ?? 0
    return total + (value < (ROMAN_VALUES[letters[at + 1] ?? ''] ?? 0) ? -value : value)
  }, 0)
}

function alphabeticValue(marker: string): number {
  return marker.toUpperCase().split('').reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0)
}

function letterMarker(value: string, delimiter: '.' | ')', hint?: OrderedStyle): Pick<WordItem, 'tag' | 'style' | 'delimiter' | 'start'> {
  const roman = ROMAN.test(value) && (hint === 'i' || hint === 'I'
    || hint !== 'a' && hint !== 'A' && (value.length > 1 || value.toUpperCase() === 'I'))
  if (roman) return { tag: 'ol', delimiter, style: value === value.toUpperCase() ? 'I' : 'i',
    start: romanValue(value) }
  return { tag: 'ol', delimiter, style: value === value.toUpperCase() ? 'A' : 'a',
    start: alphabeticValue(value) }
}

function markerParts(marker: string): { value: string, delimiter: '.' | ')' } | undefined {
  const compound = marker.match(/^(?:[0-9A-Za-z]+[.)]){2,}/)?.[0]
  if (compound !== undefined) {
    const last = [...compound.matchAll(/([0-9A-Za-z]+)([.)])/g)].at(-1)
    if (last?.[1] !== undefined) return { value: last[1], delimiter: last[2] === ')' ? ')' : '.' }
  }
  const match = marker.match(/^(?:\(([0-9A-Za-z]+)\)|([0-9A-Za-z]+)([.)]))/)
  const value = match?.[1] ?? match?.[2]
  if (value === undefined) return undefined
  return { value, delimiter: match?.[1] === undefined && match?.[3] === '.' ? '.' : ')' }
}

function orderedMarker(marker: string, hint?: OrderedStyle): Pick<WordItem, 'tag' | 'style' | 'delimiter' | 'start'> {
  const parts = markerParts(marker)
  if (parts === undefined) return { tag: 'ul' }
  const { value, delimiter } = parts
  if (/^\d+$/.test(value)) return { tag: 'ol', delimiter, start: Number(value) }
  return letterMarker(value, delimiter, hint)
}

function wordItem(node: Html.ChildNode): WordItem | undefined {
  if (!isElement(node) || node.tagName !== 'p' && !/^h[1-6]$/.test(node.tagName)) return undefined
  const value = styleOf(node, 'mso-list')
  const match = value?.match(/\b(l\d+)\s+level(\d+)\s+(lfo\d+)\b/i)
  if (!match) return undefined
  const marker = markerOf(node) ?? ''
  return { key: `${match[1]}:${match[3]}`, level: Math.max(1, Number(match[2])), marker,
    ...orderedMarker(marker) }
}

function markerBoundary(node: Html.ChildNode): 'start' | 'end' | null {
  if (!isComment(node)) return null
  if (/\[if !supportLists\]/i.test(node.data)) return 'start'
  return /\[endif\]/i.test(node.data) ? 'end' : null
}

function dropWordMarker(parent: Parent): boolean {
  let generated = false
  let removed = false
  const kept: Html.ChildNode[] = []
  for (const child of parent.childNodes) {
    const boundary = markerBoundary(child)
    if (boundary !== null) { generated = boundary === 'start'; removed = true; continue }
    if (generated) { removed = true; continue }
    if (isElement(child)) {
      if (styleOf(child, 'mso-list')?.toLowerCase() === 'ignore') { removed = true; continue }
      const childRemoved = dropWordMarker(child)
      if (child.tagName === 'span' && content(child).length === 0 && childRemoved
        && attr(child, 'id') === undefined && attr(child, 'name') === undefined) {
        removed = true
        continue
      }
      removed ||= childRemoved
    }
    kept.push(child)
  }
  replaceChildren(parent, kept)
  return removed
}

function cleanWordAttrs(node: Html.Element): void {
  node.attrs = node.attrs.flatMap(entry => {
    if (entry.name === 'class') {
      const names = entry.value.split(/\s+/).filter(name => name !== '' && !/^Mso/i.test(name))
      return names.length ? [{ name: 'class', value: names.join(' ') }] : []
    }
    if (entry.name === 'style') {
      const kept = declarations(entry.value).filter(([name]) => !name.startsWith('mso-'))
      return kept.length ? [{ name: 'style', value: kept.map(([name, value]) => `${name}: ${value}`).join('; ') }] : []
    }
    return [entry]
  })
}

function listItem(block: Html.Element): Html.Element {
  const item = element('li', block.tagName === 'p' ? content(block) : [block])
  if (block.tagName === 'p') {
    item.attrs = [...block.attrs]
    cleanWordAttrs(item)
  } else cleanWordAttrs(block)
  return item
}

class WordRun {
  readonly output: Html.ChildNode[] = []
  private readonly frames: ListFrame[] = []
  private readonly rawHtml: boolean
  private baseLevel: number | undefined

  constructor(rawHtml: boolean) { this.rawHtml = rawHtml }

  private addOther(child: Html.ChildNode): void {
    if (this.frames.length > 0 && isBlank(child)) return
    if (this.frames.length > 0 && isComment(child)) {
      if (this.rawHtml) { this.frames.length = 0; this.baseLevel = undefined }
      this.output.push(child)
      return
    }
    this.frames.length = 0
    this.baseLevel = undefined
    this.output.push(child)
  }

  private continues(frame: ListFrame, info: WordItem): boolean {
    return frame.key === info.key && frame.tag === info.tag && frame.style === info.style
      && frame.delimiter === info.delimiter
      && (info.start === undefined || frame.next === undefined || info.start === frame.next)
  }

  private frameFor(info: WordItem, level: number): ListFrame {
    const previous = this.frames[level - 1]
    if (previous !== undefined && this.continues(previous, info)) return previous
    const list = element(info.tag, [], info.tag === 'ol' && info.start !== 1 ? info.start : undefined)
    if (info.style) list.attrs.push({ name: 'type', value: info.style })
    if (info.delimiter === ')') list.attrs.push({ name: 'data-delim', value: ')' })
    const owner = this.frames[level - 2]?.last
    if (owner === undefined || owner === null) this.output.push(list)
    else { owner.childNodes.push(list); list.parentNode = owner }
    const frame = { list, last: null, key: info.key, tag: info.tag, style: info.style,
      delimiter: info.delimiter, next: undefined }
    this.frames[level - 1] = frame
    return frame
  }

  add(child: Html.ChildNode, info: WordItem | undefined, next?: WordItem): void {
    if (info === undefined || !isElement(child)) { this.addOther(child); return }
    dropWordMarker(child)
    this.baseLevel ??= info.level
    const level = Math.min(Math.max(1, info.level - this.baseLevel + 1), this.frames.length + 1)
    const previous = this.frames[level - 1]
    const hint = (previous?.key === info.key ? previous.style : undefined) ?? sequenceHint(info, next)
    const resolved = { ...info, ...orderedMarker(info.marker, hint) }
    this.frames.length = Math.min(this.frames.length, level)
    const frame = this.frameFor(resolved, level)
    const item = listItem(child)
    frame.list.childNodes.push(item)
    item.parentNode = frame.list
    frame.last = item
    frame.next = resolved.start === undefined ? undefined : resolved.start + 1
  }
}

function alphabeticSuccessor(first: string, second: string): boolean {
  return first.length === 1 && second.length === 1 && /^[A-Za-z]$/.test(first)
    && /^[A-Za-z]$/.test(second) && alphabeticValue(second) === alphabeticValue(first) + 1
}

function romanSuccessor(first: string, second: string): boolean {
  return first.length === 1 && second.length >= 2 && ROMAN.test(first) && ROMAN.test(second)
    && romanValue(second) === romanValue(first) + 1
}

function sequenceHint(info: WordItem, next?: WordItem): OrderedStyle | undefined {
  if (next?.key !== info.key || next.level !== info.level) return undefined
  const first = markerParts(info.marker)
  const second = markerParts(next.marker)
  if (first === undefined || second === undefined || first.delimiter !== second.delimiter
    || (first.value === first.value.toUpperCase()) !== (second.value === second.value.toUpperCase())) return undefined
  const upper = first.value === first.value.toUpperCase()
  if (alphabeticSuccessor(first.value, second.value)) return upper ? 'A' : 'a'
  if (romanSuccessor(first.value, second.value)) return upper ? 'I' : 'i'
  return undefined
}

function wordLists(parent: Parent, rawHtml: boolean): void {
  const run = new WordRun(rawHtml)
  const children = parent.childNodes
  const items = children.map(wordItem)
  const following: Array<WordItem | undefined> = children.map(() => undefined)
  const nextAtLevel = new Map<string, WordItem>()
  for (let at = children.length - 1; at >= 0; at--) {
    const child = children[at]
    if (child === undefined) continue
    const item = items[at]
    if (item !== undefined) {
      const key = `${item.key}:${item.level}`
      following[at] = nextAtLevel.get(key)
      nextAtLevel.set(key, item)
    } else if (!isBlank(child) && !(isComment(child) && !rawHtml)) nextAtLevel.clear()
  }
  for (let at = 0; at < children.length; at++) {
    const child = children[at]
    if (child !== undefined) run.add(child, items[at], following[at])
  }
  replaceChildren(parent, run.output)
}

function visitWord(parent: Parent, rawHtml: boolean): void {
  wordLists(parent, rawHtml)
  for (const child of parent.childNodes) if (isElement(child)) {
    cleanWordAttrs(child)
    visitWord(child, rawHtml)
  }
}

function isWordClipboard(root: Parent): boolean {
  const pending = [...root.childNodes]
  for (let child = pending.pop(); child !== undefined; child = pending.pop()) {
    if (isComment(child) && child.data.includes('StartFragment')) return true
    if (isElement(child)) {
      if ((child.tagName === 'p' || /^h[1-6]$/.test(child.tagName))
        && styleOf(child, 'mso-list') !== undefined) return true
      pending.push(...content(child))
    }
  }
  return false
}

export function wordPaste(root: Parent, rawHtml: boolean): void {
  if (isWordClipboard(root)) visitWord(root, rawHtml)
}

function setDocsStyle(node: Html.Element, kept: Array<[string, string]>): void {
  node.attrs = node.attrs.flatMap(entry => entry.name !== 'style' ? [entry] : kept.length === 0 ? []
    : [{ name: 'style', value: kept.map(([key, value]) => `${key}: ${value}`).join('; ') }])
}

function consumeNormalWeight(node: Html.Element, overrides: WeakSet<Html.Element>): void {
  if (overrides.has(node)) {
    setDocsStyle(node, declarations(attr(node, 'style') ?? '').filter(([key]) => key !== 'font-weight'))
    return
  }
  for (const child of content(node)) if (isElement(child)) consumeNormalWeight(child, overrides)
  if (node.tagName !== 'span') replaceChildren(node, content(node).flatMap(child =>
    isElement(child) && child.tagName === 'span' && child.attrs.length === 0 ? content(child) : [child]))
}

function wrapDocs(children: Html.ChildNode[], bold: boolean, italic: boolean): Html.ChildNode[] {
  if (children.length === 0) return []
  const only = children[0]
  const inner = italic && !(only !== undefined && children.length === 1 && isElement(only) && only.tagName === 'em')
    ? [element('em', children)] : children
  const first = inner[0]
  return bold && !(first !== undefined && inner.length === 1 && isElement(first) && first.tagName === 'strong')
    ? [element('strong', inner)] : inner
}

interface DocsSegment {
  node: Html.ChildNode
  normalWeight: boolean
  normalStyle: boolean
}

function overrideDocsSegment(part: DocsSegment, italic: boolean, weightOverrides: WeakSet<Html.Element>,
  styleOverrides: WeakSet<Html.Element>): Html.ChildNode[] {
  const child = part.node
  const normalWeight = part.normalWeight
  const normalStyle = italic && part.normalStyle
  if (isElement(child) && normalWeight) consumeNormalWeight(child, weightOverrides)
  if (isElement(child) && normalStyle) consumeNormalStyle(child, styleOverrides)
  const normal = isElement(child) && child.tagName === 'span' && child.attrs.length === 0 ? content(child) : [child]
  return wrapDocs(normal, !normalWeight, italic && !normalStyle)
}

function docsSegments(node: Html.ChildNode, weightOverrides: WeakSet<Html.Element>,
  styleOverrides: WeakSet<Html.Element>): DocsSegment[] {
  if (!isElement(node)) return [{ node, normalWeight: false, normalStyle: false }]
  const normalWeight = weightOverrides.has(node)
  const normalStyle = styleOverrides.has(node)
  if (normalWeight || normalStyle) return [{ node, normalWeight, normalStyle }]
  const children = content(node).flatMap(child => docsSegments(child, weightOverrides, styleOverrides))
  if (!children.some(child => child.normalWeight || child.normalStyle)) return [{ node, normalWeight: false, normalStyle: false }]
  const groups: DocsSegment[][] = []
  for (const child of children) {
    const last = groups.at(-1)
    if (last?.[0]?.normalWeight === child.normalWeight && last[0]?.normalStyle === child.normalStyle) last.push(child)
    else groups.push([child])
  }
  return groups.map(group => {
    const copy = defaultTreeAdapter.createElement(node.tagName, node.namespaceURI, node.attrs.map(entry => ({ ...entry })))
    replaceChildren(copy, group.map(child => child.node))
    return { node: copy, normalWeight: group[0]?.normalWeight ?? false, normalStyle: group[0]?.normalStyle ?? false }
  })
}

function splitBoldChildren(node: Html.Element, italic: boolean, weightOverrides: WeakSet<Html.Element>,
  styleOverrides: WeakSet<Html.Element>): Html.ChildNode[] | undefined {
  const segments = content(node).flatMap(child => docsSegments(child, weightOverrides, styleOverrides))
  if (!segments.some(child => child.normalWeight || (italic && child.normalStyle))) return undefined
  const output: Html.ChildNode[] = []
  let pending: Html.ChildNode[] = []
  const flush = (): void => {
    if (pending.length === 0) return
    output.push(...wrapDocs(pending, true, italic))
    pending = []
  }
  for (const part of segments) {
    if (!part.normalWeight && !(italic && part.normalStyle)) { pending.push(part.node); continue }
    flush()
    output.push(...overrideDocsSegment(part, italic, weightOverrides, styleOverrides))
  }
  flush()
  return output
}

function consumeNormalStyle(node: Html.Element, overrides: WeakSet<Html.Element>): void {
  if (overrides.has(node)) {
    setDocsStyle(node, declarations(attr(node, 'style') ?? '').filter(([key]) => key !== 'font-style'))
    return
  }
  for (const child of content(node)) if (isElement(child)) consumeNormalStyle(child, overrides)
  if (node.tagName !== 'span') replaceChildren(node, content(node).flatMap(child =>
    isElement(child) && child.tagName === 'span' && child.attrs.length === 0 ? content(child) : [child]))
}

function splitItalicChildren(node: Html.Element, overrides: WeakSet<Html.Element>): Html.ChildNode[] | undefined {
  const segments = content(node).flatMap(child => docsSegments(child, new WeakSet<Html.Element>(), overrides))
  if (!segments.some(child => child.normalStyle)) return undefined
  const output: Html.ChildNode[] = []
  let pending: Html.ChildNode[] = []
  const flush = (): void => {
    if (pending.length === 0) return
    output.push(element('em', pending))
    pending = []
  }
  for (const part of segments) {
    const child = part.node
    if (!part.normalStyle) { pending.push(child); continue }
    flush()
    if (isElement(child)) consumeNormalStyle(child, overrides)
    output.push(...(isElement(child) && child.tagName === 'span' && child.attrs.length === 0 ? content(child) : [child]))
  }
  flush()
  return output
}

function normalWeight(weight: string | undefined): boolean {
  return weight === 'normal' || weight !== undefined && /^\d+$/.test(weight) && Number(weight) < 600
}

function boldWeight(weight: string | undefined): boolean {
  return weight === 'bold' || weight !== undefined && /^\d+$/.test(weight) && Number(weight) >= 600
}

interface DocsStyle {
  bold: boolean
  italic: boolean
  normalWeight: boolean
  normalStyle: boolean
  kept: Array<[string, string]>
}

function docsStyle(node: Html.Element): DocsStyle {
  const declarationsOfNode = declarations(attr(node, 'style') ?? '')
  const weight = declarationsOfNode.filter(([key]) => key === 'font-weight').at(-1)?.[1].toLowerCase()
  const fontStyle = declarationsOfNode.filter(([key]) => key === 'font-style').at(-1)?.[1].toLowerCase()
  const bold = boldWeight(weight)
  const italic = fontStyle === 'italic'
  const mappedWeight = bold || normalWeight(weight)
  const mappedStyle = italic || fontStyle === 'normal'
  return {
    bold,
    italic,
    normalWeight: normalWeight(weight),
    normalStyle: fontStyle === 'normal',
    kept: declarationsOfNode.filter(([key]) => !(key === 'font-weight' && mappedWeight)
      && !(key === 'font-style' && mappedStyle)),
  }
}

function markedDocsSpan(node: Html.Element, bold: boolean, italic: boolean,
  overrides: WeakSet<Html.Element>, styleOverrides: WeakSet<Html.Element>): Html.ChildNode[] {
  const parts = bold ? splitBoldChildren(node, italic, overrides, styleOverrides)
    : italic ? splitItalicChildren(node, styleOverrides) : undefined
  if (parts !== undefined) {
    if (node.attrs.length === 0) return parts
    replaceChildren(node, parts)
    return [node]
  }
  node.tagName = bold ? 'strong' : 'em'
  node.nodeName = node.tagName
  if (bold && italic) replaceChildren(node, [element('em', content(node))])
  return [node]
}

function docsSpan(node: Html.Element, overrides: WeakSet<Html.Element>, styleOverrides: WeakSet<Html.Element>,
  consumed: WeakSet<Html.Element>): Html.ChildNode[] {
  const { bold, italic, normalWeight: weightNormal, normalStyle, kept } = docsStyle(node)
  if (bold || italic || weightNormal || normalStyle) consumed.add(node)
  if (weightNormal) overrides.add(node)
  if (normalStyle) styleOverrides.add(node)
  setDocsStyle(node, kept)
  return bold || italic ? markedDocsSpan(node, bold, italic, overrides, styleOverrides) : [node]
}

function semanticDocs(node: Html.Element, overrides: WeakSet<Html.Element>,
  styleOverrides: WeakSet<Html.Element>): Html.ChildNode[] {
  const parts = node.tagName === 'strong'
    ? splitBoldChildren(node, false, overrides, styleOverrides) : splitItalicChildren(node, styleOverrides)
  if (parts === undefined) return [node]
  if (node.attrs.length === 0) return parts
  node.tagName = 'span'
  node.nodeName = 'span'
  replaceChildren(node, parts)
  return [node]
}

function visitDocs(parent: Parent, overrides: WeakSet<Html.Element>, styleOverrides: WeakSet<Html.Element>,
  consumed: WeakSet<Html.Element>): void {
  const output: Html.ChildNode[] = []
  for (const child of parent.childNodes) {
    if (!isElement(child)) { output.push(child); continue }
    visitDocs(child, overrides, styleOverrides, consumed)
    const id = attr(child, 'id')
    if (child.tagName === 'b' && id?.startsWith('docs-internal-guid-')) {
      output.push(...content(child))
    } else if (child.tagName === 'span') {
      output.push(...docsSpan(child, overrides, styleOverrides, consumed))
    } else if (child.tagName === 'strong' || child.tagName === 'em') {
      output.push(...semanticDocs(child, overrides, styleOverrides))
    } else output.push(child)
  }
  replaceChildren(parent, output)
}

function cleanDocs(node: Html.ChildNode, bold: boolean, italic: boolean,
  consumed: WeakSet<Html.Element>): Html.ChildNode[] {
  if (!isElement(node)) return [node]
  const isBold = node.tagName === 'strong'
  const isItalic = node.tagName === 'em'
  const children = content(node).flatMap(child => cleanDocs(child, bold || isBold, italic || isItalic, consumed))
  if (node.attrs.length === 0 && ((isBold && bold) || (isItalic && italic)
    || (node.tagName === 'span' && consumed.has(node)))) return children
  replaceChildren(node, children)
  return [node]
}

export function googleDocsPaste(root: Parent): void {
  const consumed = new WeakSet<Html.Element>()
  visitDocs(root, new WeakSet<Html.Element>(), new WeakSet<Html.Element>(), consumed)
  replaceChildren(root, root.childNodes.flatMap(child => cleanDocs(child, false, false, consumed)))
}
