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

/** One identity attribute: its value and the tag it stands in. */
interface LiveValue { value: string, tag: string }

function identityValues(html: string): Map<string, LiveValue[]> {
  const values = new Map<string, LiveValue[]>(LIVE_ATTRIBUTES.map((name): [string, LiveValue[]] => [name, []]))
  mapLiveTags(html, (tag) => {
    for (const attr of tag.matchAll(IDENTITY_ATTR)) {
      values.get(attr[2]!.toLowerCase())!.push({ value: attr[3] ?? attr[4] ?? attr[5]!, tag })
    }
    return tag
  })
  return values
}

/** What two tags of one construct have in common. */
type Kind = (tag: string) => string

/** The tag without the values of its identity attributes. */
const withoutIdentity: Kind = (tag) => tag.replace(IDENTITY_ATTR, '$1$2')
/** The tag without any value. */
const withoutValues: Kind = (tag) => tag.replace(ATTR_VALUE, '')

function valuesByKind(values: readonly LiveValue[], kind: Kind): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const { tag, value } of values) {
    const key = kind(tag)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [value])
    else group.push(value)
  }
  return groups
}

/** The value for each entry of `actual` from the tags of its kind, or null where the two renders differ in their kinds. */
function pairByKind(actual: readonly LiveValue[], expected: readonly LiveValue[], kind: Kind): string[] | null {
  const own = valuesByKind(actual, kind)
  const live = valuesByKind(expected, kind)
  for (const [key, group] of own) if (live.get(key)?.length !== group.length) return null
  const next = new Map([...live].map(([key, group]) => [key, group.values()]))
  return actual.map(({ tag, value }) => next.get(kind(tag))?.next().value ?? value)
}

/**
 * The after render's value for each value of the diff, or null where they agree or their numbers differ. The render can write the
 * constructs of one block in another order, as a note reference behind its link (C2-H-081), so a value is taken from a
 * tag of the same kind. A renderer can write an allocated number in any attribute, so a kind counts only where both
 * renders have the same tags of it, first with the other attribute values and then without; order decides the rest.
 */
function liveValues(actual: readonly LiveValue[], expected: readonly LiveValue[]): string[] | null {
  if (actual.length !== expected.length || actual.every(({ value }, at) => value === expected[at]?.value)) return null
  return pairByKind(actual, expected, withoutIdentity) ?? pairByKind(actual, expected, withoutValues) ??
    expected.map(({ value }) => value)
}

/** Use the after render's live targets when independent fragments reset a host renderer's allocator. */
export function reconcileLiveAttributes(html: string, canonical: string): string {
  const expected = identityValues(canonical)
  const live = new Map([...identityValues(html)].map(([name, actual]) =>
    [name, liveValues(actual, expected.get(name) ?? [])?.values()]))
  if ([...live.values()].every((values) => values === undefined)) return html
  return mapLiveTags(html, (tag) => tag.replace(IDENTITY_ATTR, (whole, space: string, name: string) => {
    const value = live.get(name.toLowerCase())?.next().value
    if (value === undefined) return whole
    const quote = whole.includes('="') ? '"' : whole.includes("='") ? "'" : ''
    return `${space}${name}=${quote}${value}${quote}`
  }))
}
