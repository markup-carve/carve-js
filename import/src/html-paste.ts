// Producer-specific HTML cleanup before the generic importer reads semantic elements.
import { defaultTreeAdapter, html, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { attr, content, isBlank, isComment, isElement, isText } from './html-dom.ts'

type Parent = Html.ParentNode
interface WordItem { key: string, level: number, tag: 'ol' | 'ul', start?: number }
interface ListFrame { list: Html.Element, last: Html.Element | null, key: string, tag: 'ol' | 'ul' }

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

function declarations(style: string): Array<[string, string]> {
  return style.split(';').flatMap(part => {
    const colon = part.indexOf(':')
    return colon < 0 ? [] : [[part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]]
  })
}

function styleOf(node: Html.Element, key: string): string | undefined {
  return declarations(attr(node, 'style') ?? '').find(([name]) => name === key)?.[1]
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

function wordItem(node: Html.ChildNode): WordItem | undefined {
  if (!isElement(node) || node.tagName !== 'p' && !/^h[1-6]$/.test(node.tagName)) return undefined
  const value = styleOf(node, 'mso-list')
  const match = value?.match(/\b(l\d+)\s+level(\d+)\s+(lfo\d+)\b/i)
  if (!match) return undefined
  const marker = markerOf(node) ?? ''
  const number = marker.match(/^(\d+)[.)]/)
  return { key: `${match[1]}:${match[3]}`, level: Math.max(1, Number(match[2])),
    tag: number || /^[a-zivxlcdm]+[.)]/i.test(marker) ? 'ol' : 'ul',
    ...(number ? { start: Number(number[1]) } : {}) }
}

function markerBoundary(node: Html.ChildNode): 'start' | 'end' | null {
  if (!isComment(node)) return null
  if (/\[if !supportLists\]/i.test(node.data)) return 'start'
  return /\[endif\]/i.test(node.data) ? 'end' : null
}

function dropWordMarker(parent: Parent): void {
  let generated = false
  const kept: Html.ChildNode[] = []
  for (const child of parent.childNodes) {
    const boundary = markerBoundary(child)
    if (boundary !== null) { generated = boundary === 'start'; continue }
    if (generated) continue
    if (isElement(child)) {
      if (styleOf(child, 'mso-list')?.toLowerCase() === 'ignore') continue
      dropWordMarker(child)
      if (child.tagName === 'span' && content(child).length === 0) continue
    }
    kept.push(child)
  }
  replaceChildren(parent, kept)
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

class WordRun {
  readonly output: Html.ChildNode[] = []
  private readonly frames: ListFrame[] = []

  add(child: Html.ChildNode): void {
    const info = wordItem(child)
    if (info === undefined && this.frames.length > 0 && isBlank(child)) return
    if (info === undefined) { this.frames.length = 0; this.output.push(child); return }
    dropWordMarker(child as Html.Element)
    const level = Math.min(info.level, this.frames.length + 1)
    this.frames.length = Math.min(this.frames.length, level)
    let frame = this.frames[level - 1]
    if (frame === undefined || frame.key !== info.key || frame.tag !== info.tag) {
      const list = element(info.tag, [], info.tag === 'ol' && info.start !== 1 ? info.start : undefined)
      const owner = this.frames[level - 2]?.last
      if (owner === undefined || owner === null) this.output.push(list)
      else { owner.childNodes.push(list); list.parentNode = owner }
      frame = { list, last: null, key: info.key, tag: info.tag }
      this.frames[level - 1] = frame
    }
    const block = child as Html.Element
    const item = element('li', block.tagName === 'p' ? content(block) : [block])
    if (block.tagName === 'p') {
      item.attrs = [...block.attrs]
      cleanWordAttrs(item)
    } else cleanWordAttrs(block)
    frame.list.childNodes.push(item)
    item.parentNode = frame.list
    frame.last = item
  }
}

function wordLists(parent: Parent): void {
  const run = new WordRun()
  for (const child of parent.childNodes) run.add(child)
  replaceChildren(parent, run.output)
}

function visitWord(parent: Parent): void {
  wordLists(parent)
  for (const child of parent.childNodes) if (isElement(child)) {
    cleanWordAttrs(child)
    visitWord(child)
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

export function wordPaste(root: Parent): void { if (isWordClipboard(root)) visitWord(root) }

function docsSpan(node: Html.Element): Html.ChildNode[] {
  const style = declarations(attr(node, 'style') ?? '')
  const weight = style.find(([key]) => key === 'font-weight')?.[1].toLowerCase()
  const italic = style.find(([key]) => key === 'font-style')?.[1].toLowerCase() === 'italic'
  const bold = weight === 'bold' || weight !== undefined && /^\d+$/.test(weight) && Number(weight) >= 600
  if (!bold && !italic) return [node]
  const kept = style.filter(([key]) => key !== 'font-weight' && key !== 'font-style')
  node.attrs = node.attrs.flatMap(entry => entry.name !== 'style' ? [entry] : kept.length === 0 ? []
    : [{ name: 'style', value: kept.map(([key, value]) => `${key}: ${value}`).join('; ') }])
  node.tagName = bold ? 'strong' : 'em'
  node.nodeName = node.tagName
  if (bold && italic) replaceChildren(node, [element('em', content(node))])
  return [node]
}

function visitDocs(parent: Parent): void {
  const output: Html.ChildNode[] = []
  for (const child of parent.childNodes) {
    if (!isElement(child)) { output.push(child); continue }
    visitDocs(child)
    const id = attr(child, 'id')
    if (child.tagName === 'b' && id?.startsWith('docs-internal-guid-')) {
      output.push(...content(child))
    } else output.push(...(child.tagName === 'span' ? docsSpan(child) : [child]))
  }
  replaceChildren(parent, output)
}

export function googleDocsPaste(root: Parent): void { visitDocs(root) }
