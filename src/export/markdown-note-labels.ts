// The footnote labels of the Markdown export, where GFM reads fewer labels than Carve.
import { stripBidi } from './common.ts'
import { clean } from './markdown-inline.ts'

/** What GitHub or CommonMark does not read inside a footnote label: spaces, brackets, code, escapes and HTML. */
const UNSPELLABLE = /[ \t\r\n[\]\\`&<>]+/gu

/** GFM reads no longer label. A generated one keeps `NUMBER_ROOM` free for its number. */
const LONGEST_LABEL = 999
const NUMBER_ROOM = 12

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
    if (label.length > LONGEST_LABEL || label.search(UNSPELLABLE) >= 0 || !claim(label)) return true
    written.set(label, label)
    return false
  })
  const counts = new Map<string, number>()
  for (const label of others) {
    // `_`, as GFM numbers the references to a note itself: the second one to `a` has the id `fnref-a-2`.
    const base = label.replace(UNSPELLABLE, '_')
    const stem = base.slice(0, LONGEST_LABEL - NUMBER_ROOM).replace(/[\ud800-\udbff]$/u, '')
    const key = folded(stem)
    let count = counts.get(key) ?? 1
    let own = base.length > LONGEST_LABEL ? stem : base
    while (!claim(own)) own = `${stem}_${++count}`
    counts.set(key, count)
    written.set(label, own)
  }
  return written
}
