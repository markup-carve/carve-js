// A direct HTML path for the stateless, unambiguous ASCII core subset.
// Anything that needs the complete block or inline grammar returns undefined.
import { foldLabel } from './ast-attributes.ts'
import { escapeAttribute, escapeText, passesPolicy } from './html-attributes.ts'
import { type Settings } from './options.ts'
import { slugify } from './slug.ts'

interface Definition { href: string }
interface Result { html: string, next: number }

const MARK = /[*/`\[]/g
const COMPLEX = /[{}^\\<>_~!@$=#:"']|--|\.\.\.|\/\*|\*\/|``|\+-|\((?:c|r|tm)\)/
const THEMATIC_BREAK = /^\*{3,}$/
const BLOCK = /^(?:\s|#|\* |\+ |- |> |\||\{|:::|```|~~~|\.{1,9} |[A-Za-z0-9]+[.)] )/

function plain(text: string): boolean {
  return !COMPLEX.test(text) && !/[\x00-\x1f\x7f-\uffff]/.test(text)
}

function word(code: number): boolean {
  return code >= 48 && code <= 57 || code >= 65 && code <= 90 || code >= 97 && code <= 122
}

interface InlineState { at: number; out: string }

function emphasis(text: string, mark: string, state: InlineState,
  definitions: ReadonlyMap<string, Definition>, settings: Settings): boolean {
  const at = state.at
  const close = text.indexOf(mark, at + 1)
  if (close <= at + 1 || text[at + 1] === ' ' || text[close - 1] === ' ' ||
    (at > 0 && (word(text.charCodeAt(at - 1)) || text[at - 1] === mark)) ||
    word(text.charCodeAt(close + 1))) return false
  const child = inline(text.slice(at + 1, close), definitions, settings)
  if (child === undefined) return false
  const tag = mark === '*' ? 'strong' : 'em'
  state.out += `<${tag}>${child}</${tag}>`
  state.at = close + 1
  return true
}

function codeSpan(text: string, state: InlineState): boolean {
  const at = state.at
  const close = text.indexOf('`', at + 1)
  if (close <= at + 1 || text[at + 1] === ' ' || text[close - 1] === ' ') return false
  state.out += `<code>${escapeText(text.slice(at + 1, close))}</code>`
  state.at = close + 1
  return true
}

function link(text: string, state: InlineState,
  definitions: ReadonlyMap<string, Definition>, settings: Settings): boolean {
  const at = state.at
  const labelEnd = text.indexOf(']', at + 1)
  if (labelEnd < 0) return false
  const label = text.slice(at + 1, labelEnd)
  let href: string
  let end: number
  if (text[labelEnd + 1] === '(') {
    const close = text.indexOf(')', labelEnd + 2)
    if (close < 0) return false
    href = text.slice(labelEnd + 2, close)
    end = close + 1
  } else if (text[labelEnd + 1] === '[') {
    const close = text.indexOf(']', labelEnd + 2)
    if (close < 0) return false
    const definition = definitions.get(foldLabel(text.slice(labelEnd + 2, close)))
    if (definition === undefined) return false
    href = definition.href
    end = close + 1
  } else return false
  if (!/^https?:\/\/[A-Za-z0-9./_-]+$/.test(href) || !passesPolicy(settings, href)) return false
  const child = inline(label, definitions, settings)
  if (child === undefined) return false
  state.out += `<a href="${escapeAttribute(href)}">${child}</a>`
  state.at = end
  return true
}

function inline(text: string, definitions: ReadonlyMap<string, Definition>, settings: Settings): string | undefined {
  if (text.includes('**') || text.includes('``')) return undefined
  const state: InlineState = { at: 0, out: '' }
  let plainStart = 0
  while (state.at < text.length) {
    MARK.lastIndex = state.at
    const match = MARK.exec(text)
    if (match === null) break
    state.at = match.index
    const before = text.slice(plainStart, state.at)
    if (!plain(before)) return undefined
    state.out += escapeText(before)
    const mark = text[state.at]!
    const accepted = mark === '*' || mark === '/' ? emphasis(text, mark, state, definitions, settings)
      : mark === '`' ? codeSpan(text, state) : link(text, state, definitions, settings)
    if (!accepted) return undefined
    plainStart = state.at
  }
  const rest = text.slice(plainStart)
  return plain(rest) ? state.out + escapeText(rest) : undefined
}

function indent(depth: number): string { return '  '.repeat(depth) }

function listItem(lines: readonly string[], start: number, column: number, depth: number,
  definitions: ReadonlyMap<string, Definition>, settings: Settings): Result | undefined {
  const body = lines[start]!.slice(column + 2)
  if (body === '' || body.startsWith(' ') || body.endsWith(' ') || BLOCK.test(body)) return undefined
  const content = inline(body, definitions, settings)
  if (content === undefined) return undefined
  let at = start + 1
  let nestedAt = at
  while (lines[nestedAt] === '') nestedAt++
  let nested: Result | undefined
  if (lines[nestedAt]?.startsWith(`${' '.repeat(column + 2)}- `)) {
    if (nestedAt - at > 1) return undefined
    nested = list(lines, nestedAt, column + 2, depth + 2, definitions, settings)
    if (nested === undefined) return undefined
    at = nested.next
  }
  return { html: nested === undefined ? `${indent(depth + 1)}<li>${content}</li>`
    : `${indent(depth + 1)}<li>${content}\n${nested.html}\n${indent(depth + 1)}</li>`, next: at }
}

function listTail(lines: readonly string[], at: number, column: number): 'continue' | 'break' | 'bail' {
  if (lines[at] === '') {
    let next = at + 1
    while (lines[next] === '') next++
    return lines[next]?.startsWith(`${' '.repeat(column)}- `) ? 'bail' : 'break'
  }
  return lines[at]?.startsWith(`${' '.repeat(column + 2)}- `) ? 'bail' : 'continue'
}

/** A tight dash list, possibly with a nested list separated by one blank line. */
function list(lines: readonly string[], start: number, column: number, depth: number,
  definitions: ReadonlyMap<string, Definition>, settings: Settings): Result | undefined {
  if (depth > 64) return undefined
  const parts: string[] = [`${indent(depth)}<ul>`]
  let at = start
  let count = 0
  while (at < lines.length) {
    const line = lines[at]!
    if (!line.startsWith(`${' '.repeat(column)}- `)) break
    const item = listItem(lines, at, column, depth, definitions, settings)
    if (item === undefined) return undefined
    parts.push(item.html)
    at = item.next
    count++
    const tail = listTail(lines, at, column)
    if (tail === 'bail') return undefined
    if (tail === 'break') break
  }
  if (count === 0) return undefined
  parts.push(`${indent(depth)}</ul>`)
  return { html: parts.join('\n'), next: at }
}

function definitionsOf(lines: readonly string[]): Map<string, Definition> | undefined {
  const definitions = new Map<string, Definition>()
  let fence = false
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!
    if (line.startsWith('```')) { fence = !fence; continue }
    if (fence || !line.includes(']:')) continue
    const match = /^\[([A-Za-z0-9 -]+)\]: (https?:\/\/[A-Za-z0-9./_-]+)$/.exec(line)
    if (match === null || (at > 0 && lines[at - 1] !== '' && !/^\[[^\]]+\]: /.test(lines[at - 1]!)) ||
      (at + 1 < lines.length && lines[at + 1] !== '' && !/^\[[^\]]+\]: /.test(lines[at + 1]!))) return undefined
    const key = foldLabel(match[1]!)
    // C2-I-079: a label of only spaces is no label, and `[]` behind a text would look up its empty key.
    if (key === '') return undefined
    if (!definitions.has(key)) definitions.set(key, { href: match[2]! })
  }
  return definitions
}

interface CoreState {
  at: number
  previousEnd: number
  sections: number[]
  ids: Map<string, number>
  parts: string[]
  lines: readonly string[]
  definitions: ReadonlyMap<string, Definition>
  settings: Settings
}

function heading(state: CoreState, match: RegExpExecArray): boolean {
  const title = match[2]!
  if (title.startsWith(' ') || title.endsWith(' ') || !/^[A-Za-z0-9 ]+$/.test(title)) return false
  const { sections, parts, ids, settings } = state
  const level = match[1]!.length
  while (sections.at(-1) !== undefined && sections.at(-1)! >= level) {
    parts.push(`${indent(sections.length - 1)}</section>`)
    sections.pop()
  }
  const base = slugify(title, settings.headingIds)
  let id = base
  let suffix = ids.get(base) ?? 2
  while (ids.has(id)) id = `${base}-${suffix++}`
  ids.set(base, suffix)
  ids.set(id, 2)
  parts.push(`${indent(sections.length)}<section id="${escapeAttribute(id)}">`)
  parts.push(`${indent(sections.length + 1)}<h${level}>${escapeText(title)}</h${level}>`)
  sections.push(level)
  state.at++
  return true
}

function fence(state: CoreState, current: string): boolean {
  const { lines, parts, sections } = state
  const language = current.slice(3)
  let close = state.at + 1
  while (close < lines.length && lines[close] !== '```') {
    // C2-B-109: a closer may stand at any indent.
    if (lines[close]!.trimStart().startsWith('```')) return false
    close++
  }
  if (close === lines.length) return false
  const body = lines.slice(state.at + 1, close).map((line) => `${escapeText(line)}\n`).join('')
  parts.push(`${indent(sections.length)}<pre><code${language === '' ? '' : ` class="language-${language}"`}>${body}</code></pre>`)
  state.at = close + 1
  return true
}

function quote(state: CoreState): boolean {
  const { lines, parts, sections, definitions, settings } = state
  const quoted: string[] = []
  while (lines[state.at]?.startsWith('> ')) {
    const body = lines[state.at]!.slice(2)
    if (body === '' || body.endsWith(' ') || BLOCK.test(body)) return false
    const html = inline(body, definitions, settings)
    if (html === undefined) return false
    quoted.push(html)
    state.at++
  }
  parts.push(`${indent(sections.length)}<blockquote><p>${quoted.join('\n')}</p></blockquote>`)
  return true
}

function paragraph(state: CoreState): boolean {
  const { lines, parts, sections, definitions, settings } = state
  const rendered: string[] = []
  while (lines[state.at] !== undefined && lines[state.at] !== '') {
    const body = lines[state.at]!
    if (rendered.length > 0 && THEMATIC_BREAK.test(body)) break
    if (body !== '---' && (BLOCK.test(body) || body.startsWith(': '))) return false
    if (body.endsWith(' ')) return false
    const html = body === '---' ? '—' : inline(body, definitions, settings)
    if (html === undefined) return false
    rendered.push(html)
    state.at++
  }
  parts.push(`${indent(sections.length)}<p>${rendered.join('\n')}</p>`)
  return true
}

function block(state: CoreState): boolean {
  const current = state.lines[state.at]!
  if (THEMATIC_BREAK.test(current)) {
    state.parts.push(`${indent(state.sections.length)}<hr>`)
    state.at++
    return true
  }
  const match = /^(#{1,6}) ([^#].*)$/.exec(current)
  if (match !== null) return heading(state, match)
  if (/^```[A-Za-z0-9-]*$/.test(current)) return fence(state, current)
  if (current.startsWith('- ')) {
    const rendered = list(state.lines, state.at, 0, state.sections.length, state.definitions, state.settings)
    if (rendered === undefined) return false
    state.parts.push(rendered.html)
    state.at = rendered.next
    return true
  }
  if (current.startsWith('> ')) return quote(state)
  return paragraph(state)
}

function simpleCoreSource(source: string): boolean {
  return source !== '' && !source.startsWith('---') && !/[^\x09\x0a\x20-\x7e]/.test(source) && !source.includes('\t') &&
    !source.includes('%%') && !source.includes('::') && !source.includes('![') &&
    !source.includes('[^') && !source.includes('^[') && !source.includes('</#') &&
    !/(?:^|\n)\+/.test(source) && !source.includes('\\') && !source.includes('  \n')
}

/** This path is used only with the default options; all uncertain forms return undefined. */
export function fastCoreHtml(source: string, settings: Settings): string | undefined {
  if (!simpleCoreSource(source)) return undefined
  const lines = source.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const definitions = definitionsOf(lines)
  if (definitions === undefined) return undefined
  const state: CoreState = { at: 0, previousEnd: -1, sections: [], ids: new Map(), parts: [], lines, definitions, settings }
  while (state.at < lines.length) {
    const current = lines[state.at]!
    if (current === '' || /^\[[^\]]+\]: /.test(current)) { state.at++; continue }
    // A line right after a block may continue it lazily; only a star run interrupts (C2-B-200).
    if (state.previousEnd === state.at && !THEMATIC_BREAK.test(current)) return undefined
    if (!block(state)) return undefined
    state.previousEnd = state.at
  }
  while (state.sections.length > 0) {
    state.parts.push(`${indent(state.sections.length - 1)}</section>`)
    state.sections.pop()
  }
  return state.parts.join('\n')
}
