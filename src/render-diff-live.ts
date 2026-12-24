// renderDiff: the live identity attributes of the after render, written back over independently rendered fragments.
const HTML_TAG_START = /<\/?[A-Za-z]/g
const IDENTITY_ATTR = new RegExp(
  String.raw`(\s)(id|name|href|for|aria-labelledby|aria-describedby|` +
  String.raw`aria-controls|aria-owns|headers)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, 'gi')
const ATTR_VALUE = /=(?:"[^"]*"|'[^']*'|[^\s>]+)/g
const LIVE_ATTRIBUTES = ['id', 'name', 'href', 'for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns',
  'headers']

function htmlTagEnd(html: string, start: number): number {
  let quote = ''
  for (let at = start; at < html.length; at++) {
    const char = html[at]!
    if (quote !== '') { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") quote = char
    else if (char === '>') return at + 1
  }
  return -1
}

function mapTag(tag: string, deleted: boolean[], visit: (tag: string) => string): string {
  if (/^<\/del\b/.test(tag)) { deleted.pop(); return tag }
  const hidden = deleted.at(-1) ?? false
  if (!/^<del\b/.test(tag)) return hidden ? tag : visit(tag)
  const generated = tag.includes('class="carve-diff"')
  deleted.push(hidden || generated)
  return hidden || generated ? tag : visit(tag)
}

function mapLiveTags(html: string, visit: (tag: string) => string): string {
  const deleted: boolean[] = []
  const output: string[] = []
  let last = 0
  for (let match = HTML_TAG_START.exec(html); match !== null; match = HTML_TAG_START.exec(html)) {
    const end = htmlTagEnd(html, match.index)
    if (end < 0) break
    output.push(html.slice(last, match.index), mapTag(html.slice(match.index, end), deleted, visit))
    last = end
    HTML_TAG_START.lastIndex = end
  }
  HTML_TAG_START.lastIndex = 0
  output.push(html.slice(last))
  return output.join('')
}

/** One identity attribute: its value, its tag without the values of all of them, and its tag without any value. */
interface LiveValue { value: string, tag: string, shape: string }

function identityValues(html: string): Map<string, LiveValue[]> {
  const values = new Map<string, LiveValue[]>(LIVE_ATTRIBUTES.map((name): [string, LiveValue[]] => [name, []]))
  mapLiveTags(html, (tag) => {
    let kind: Omit<LiveValue, 'value'> | undefined
    for (const attr of tag.matchAll(IDENTITY_ATTR)) {
      kind ??= { tag: tag.replace(IDENTITY_ATTR, '$1$2'), shape: tag.replace(ATTR_VALUE, '') }
      values.get(attr[2]!.toLowerCase())!.push({ value: attr[3] ?? attr[4] ?? attr[5]!, ...kind })
    }
    return tag
  })
  return values
}

type Kind = 'tag' | 'shape'

function valuesByKind(values: readonly LiveValue[], kind: Kind): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const entry of values) {
    const group = groups.get(entry[kind])
    if (group === undefined) groups.set(entry[kind], [entry.value])
    else group.push(entry.value)
  }
  return groups
}

/** The value for each entry of `actual` from the tags of its kind, or null where the two renders differ in their kinds. */
function pairByKind(actual: readonly LiveValue[], expected: readonly LiveValue[], kind: Kind): string[] | null {
  const own = valuesByKind(actual, kind)
  const live = valuesByKind(expected, kind)
  for (const [key, group] of own) if (live.get(key)?.length !== group.length) return null
  const next = new Map([...live].map(([key, group]) => [key, group.values()]))
  return actual.map((entry) => next.get(entry[kind])?.next().value ?? entry.value)
}

/**
 * The after render's value for each value of the diff, or null where their numbers differ. The render can write the
 * constructs of one block in another order, as a note reference behind its link (C2-H-081), so a value is taken from a
 * tag of the same kind. A renderer can write an allocated number in any attribute, so a kind counts only where both
 * renders have the same tags of it, first with the other attribute values and then without; order decides the rest.
 */
function liveValues(actual: readonly LiveValue[], expected: readonly LiveValue[]): string[] | null {
  if (actual.length !== expected.length) return null
  return pairByKind(actual, expected, 'tag') ?? pairByKind(actual, expected, 'shape') ?? expected.map(({ value }) => value)
}

/** Use the after render's live targets when independent fragments reset a host renderer's allocator. */
export function reconcileLiveAttributes(html: string, canonical: string): string {
  const expected = identityValues(canonical)
  const live = new Map([...identityValues(html)].map(([name, actual]) =>
    [name, liveValues(actual, expected.get(name) ?? [])?.values()]))
  return mapLiveTags(html, (tag) => tag.replace(IDENTITY_ATTR, (whole, space: string, name: string) => {
    const value = live.get(name.toLowerCase())?.next().value
    if (value === undefined) return whole
    const quote = whole.includes('="') ? '"' : whole.includes("='") ? "'" : ''
    return `${space}${name}=${quote}${value}${quote}`
  }))
}
