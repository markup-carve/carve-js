// The footnote labels of the Markdown export, where GFM reads fewer labels than Carve.
import { stripBidi } from './common.ts'
import { clean } from './markdown-inline.ts'

/** What GitHub or CommonMark does not read inside a footnote label: spaces, brackets, code, escapes and HTML. */
const UNSPELLABLE = /[ \t\r\n[\]\\`&<>]+/gu

/** GFM matches labels without regard to case; Carve keeps it (C2-I-079). */
function folded(label: string): string {
  return stripBidi(clean(label)).toLowerCase().toUpperCase()
}

/**
 * The label the export writes for each of `labels`, in the order of the definitions. A label GFM reads as Carve does
 * stays; any other one, and the later of two that GFM takes for one, gets a label no other note has.
 */
export function gfmNoteLabels(labels: readonly string[]): Map<string, string> {
  const written = new Map<string, string>()
  const taken = new Set<string>()
  const claim = (label: string): boolean => taken.size < taken.add(folded(label)).size
  const others = labels.filter((label) => {
    if (label.search(UNSPELLABLE) >= 0 || !claim(label)) return true
    written.set(label, label)
    return false
  })
  const counts = new Map<string, number>()
  for (const label of others) {
    const base = label.replace(UNSPELLABLE, '-')
    const key = folded(base)
    let count = counts.get(key) ?? 1
    let own = base
    while (!claim(own)) own = `${base}-${++count}`
    counts.set(key, count)
    written.set(label, own)
  }
  return written
}
