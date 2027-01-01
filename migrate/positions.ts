// C2-A-141: 0.1 offsets count code points, 2.0 offsets count UTF-8 bytes.
import { pushAll, pushReversed } from '../src/arrays.ts'
import { integer, loss, object, type Fields, type MigrationState } from './shared.ts'

type Visit = (node: Fields, path: string) => void

/** Visits the nodes in document order, without recursion: a chain of includes is deeper than the call stack. */
function walk(root: unknown, base: string, visit: Visit): void {
  const pending: [unknown, string][] = [[root, base]]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [value, path] = next
    if (Array.isArray(value)) { pushReversed(pending, value.map((entry, index): [unknown, string] => [entry, `${path}/${index}`])); continue }
    if (!object(value)) continue
    if (typeof value['type'] === 'string') visit(value, path)
    pushReversed(pending, Object.entries(value).filter(([key]) => key !== 'pos' && key !== 'data' && key !== 'payload' && key !== 'props')
      .map(([key, entry]): [unknown, string] => [entry, `${path}/${key}`]))
  }
}

function nonAscii(root: unknown): boolean {
  const pending = [root]
  while (pending.length > 0) {
    const value = pending.pop()
    if (typeof value === 'string' && /[^\x00-\x7f]/u.test(value)) return true
    if (Array.isArray(value)) pushAll(pending, value as unknown[])
    else if (object(value)) for (const [key, entry] of Object.entries(value)) if (key !== 'pos') pending.push(entry)
  }
  return false
}

/** The UTF-8 byte offset of each code point offset of `source`, its length included. */
function byteOffsets(source: string): number[] {
  const offsets = [0]
  let bytes = 0
  for (const character of source) {
    const point = character.codePointAt(0) ?? 0
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
    offsets.push(bytes)
  }
  return offsets
}

function convert(pos: Fields, offsets: readonly number[]): boolean {
  const start = offsets[integer(pos['startOffset']) ?? -1]
  const end = offsets[integer(pos['endOffset']) ?? -1]
  if (start === undefined || end === undefined) return false
  pos['startOffset'] = start
  pos['endOffset'] = end
  return true
}

/**
 * With the source each offset is converted; without it an offset is kept only when no string of the tree holds a
 * character past ASCII, and otherwise every `pos` is dropped with one loss at the first.
 */
export function byteOffsetPositions(document: Fields, state: MigrationState, base: string): void {
  const offsets = state.source === undefined ? undefined : byteOffsets(state.source)
  if (offsets === undefined && !nonAscii(document)) return
  let reported = false
  walk(document, base, (node, path) => {
    if (!object(node['pos'])) return
    const pos = { ...node['pos'] }
    if (offsets !== undefined && convert(pos, offsets)) { node['pos'] = pos; return }
    delete node['pos']
    if (reported) return
    reported = true
    loss(state, `${path}/pos`, offsets === undefined
      ? 'positions dropped: 0.1 offsets count code points and no source was given to count bytes'
      : 'positions dropped: an offset lies past the end of the source')
  })
}
