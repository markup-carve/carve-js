// C2-L-025, C2-L-028, C2-L-052: the source-layout record reads the region lines of an effective plus form behind
// their virtual prefix; offsets stay authored.
import { columnOf, lineEndOf, lineStartOf } from './layout-lines.ts'
import { type PlusRecord } from './state.ts'

interface VirtualLine {
  prefix: string
  merged: boolean
  blank: boolean
}

/** The virtual prefix of each region line of a source, by the offset of its line start. */
export class VirtualLines {
  private readonly lines = new Map<number, VirtualLine>()

  constructor(src: string, records: readonly PlusRecord[]) {
    for (const record of records) {
      if (record.regionEnd < 0) continue
      const plusLine = lineStartOf(src, record.plus)
      let at = src.indexOf('\n', record.plus) + 1
      if (record.marker) {
        this.lines.set(at, { prefix: src.slice(plusLine, record.plus), merged: true, blank: false })
        at = src.indexOf('\n', at) + 1
      } else this.lines.set(plusLine, { prefix: '', merged: false, blank: true })
      for (; at > 0 && at < record.regionEnd; at = src.indexOf('\n', at) + 1) {
        this.lines.set(at, { prefix: record.prefix, merged: false, blank: false })
      }
    }
  }

  line(start: number): VirtualLine | undefined {
    return this.lines.get(start)
  }

  merged(start: number): boolean {
    return this.lines.get(start)?.merged === true
  }

  blank(start: number): boolean {
    return this.lines.get(start)?.blank === true
  }
}

export function virtualLines(src: string, records: readonly PlusRecord[]): VirtualLines | undefined {
  return records.some((record) => record.regionEnd >= 0) ? new VirtualLines(src, records) : undefined
}

/** `columnOf`, for a region line as it reads behind its virtual prefix. */
export function virtualColumnOf(src: string, offset: number, quotes: number, virtual?: VirtualLines): number {
  const start = lineStartOf(src, offset)
  const line = virtual?.line(start)
  if (line === undefined) return columnOf(src, offset, quotes)
  const text = line.prefix + src.slice(start, lineEndOf(src, start))
  return columnOf(text, line.prefix.length + offset - start, quotes)
}
