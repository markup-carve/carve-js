// renderDiff: the live identity attributes of the after render, written back over independently rendered fragments.
const HTML_TAG_START = /<\/?[A-Za-z]/g
const IDENTITY_ATTR = new RegExp(
  String.raw`(\s)(id|name|href|for|aria-labelledby|aria-describedby|` +
  String.raw`aria-controls|aria-owns|headers)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, 'gi')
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

/** One identity attribute: its value, and its tag without the values of all of them. */
interface LiveValue { value: string, tag: string }

function identityValues(html: string): Map<string, LiveValue[]> {
  const values = new Map<string, LiveValue[]>(LIVE_ATTRIBUTES.map((name): [string, LiveValue[]] => [name, []]))
  mapLiveTags(html, (tag) => {
    let bare: string | undefined
    for (const attr of tag.matchAll(IDENTITY_ATTR)) {
      bare ??= tag.replace(IDENTITY_ATTR, '$1$2')
      values.get(attr[2]!.toLowerCase())!.push({ value: attr[3] ?? attr[4] ?? attr[5]!, tag: bare })
    }
    return tag
  })
  return values
}

function byTag(values: readonly LiveValue[]): Map<string, LiveValue[]> {
  const groups = new Map<string, LiveValue[]>()
  for (const entry of values) {
    const group = groups.get(entry.tag)
    if (group === undefined) groups.set(entry.tag, [entry])
    else group.push(entry)
  }
  return groups
}

/**
 * The after render's value for each value of the diff, or null where their numbers differ. The render can write the
 * constructs of one block in another order, as a note reference behind its link (C2-H-081), so a value is taken from a
 * tag of the same kind; what no such tag settles is taken in order.
 */
function liveValues(actual: readonly LiveValue[], expected: readonly LiveValue[]): string[] | null {
  if (actual.length !== expected.length) return null
  const kinds = byTag(actual)
  const live = byTag(expected)
  const settled = (tag: string): boolean => kinds.get(tag)?.length === live.get(tag)?.length
  const rest = expected.filter(({ tag }) => !settled(tag)).values()
  const next = new Map([...live].map(([tag, group]) => [tag, group.values()]))
  return actual.map(({ tag, value }) => (settled(tag) ? next.get(tag) : rest)?.next().value?.value ?? value)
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
