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

function identityValues(html: string): Map<string, string[]> {
  const values = new Map<string, string[]>(LIVE_ATTRIBUTES.map((name): [string, string[]] => [name, []]))
  mapLiveTags(html, (tag) => {
    for (const attr of tag.matchAll(IDENTITY_ATTR)) values.get(attr[2]!.toLowerCase())!.push(attr[3] ?? attr[4] ?? attr[5]!)
    return tag
  })
  return values
}

/** Use the after render's live targets when independent fragments reset a host renderer's allocator. */
export function reconcileLiveAttributes(html: string, canonical: string): string {
  const expected = identityValues(canonical)
  const actual = identityValues(html)
  const seen = new Map<string, number>(LIVE_ATTRIBUTES.map((name): [string, number] => [name, 0]))
  return mapLiveTags(html, (tag) => tag.replace(IDENTITY_ATTR, (whole, space: string, name: string) => {
    const key = name.toLowerCase()
    const at = seen.get(key)!
    seen.set(key, at + 1)
    if (expected.get(key)!.length !== actual.get(key)!.length) return whole
    const quote = whole.includes('="') ? '"' : whole.includes("='") ? "'" : ''
    return `${space}${name}=${quote}${expected.get(key)![at]}${quote}`
  }))
}
