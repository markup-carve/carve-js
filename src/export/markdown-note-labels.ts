// The footnote labels of the Markdown export, where GFM reads fewer labels than Carve.
import { stripBidi } from './common.ts'
import { clean } from './markdown-inline.ts'

/** What GitHub or CommonMark does not read inside a footnote label: spaces, brackets, code, escapes and HTML. */
const UNSPELLABLE = /[ \t\r\n[\]\\`&<>]+/gu

/** GFM reads no longer label. A generated one keeps `NUMBER_ROOM` free for its number. */
const LONGEST_LABEL = 999
const NUMBER_ROOM = 12

/** What the export writes of a label: it drops control and bidi characters. */
function shown(label: string): string {
  return stripBidi(clean(label))
}

/** GFM matches labels without regard to case; Carve keeps it (C2-I-079). */
function folded(label: string): string {
  return label.toLowerCase().toUpperCase()
}

/** The labels written so far. GFM gives reference 2 to `a` the id `a-2`, so a generated label keeps clear of those too. */
class WrittenLabels {
  private readonly keys = new Set<string>()
  /** `A` for a written label `a-2`. */
  private readonly numbered = new Set<string>()

  /** Takes the label unless GFM would read another one as the same. */
  claim(label: string): boolean {
    const key = folded(label)
    if (this.keys.has(key)) return false
    this.keys.add(key)
    this.numbered.add(key.replace(/-\d+$/u, ''))
    return true
  }

  claimGenerated(label: string): boolean {
    const key = folded(label)
    const stem = key.replace(/-\d+$/u, '')
    return !this.numbered.has(key) && !this.keys.has(stem) && this.claim(label)
  }
}

/**
 * The label the export writes for each of `labels`, in the order of the definitions. A label GFM reads as Carve does
 * stays; any other one, and the later of two that GFM takes for one, gets a label no other note has.
 */
export function gfmNoteLabels(labels: readonly string[]): Map<string, string> {
  const written = new Map<string, string>()
  const taken = new WrittenLabels()
  const others = labels.filter((label) => {
    const own = shown(label)
    if (own === '' || own.length > LONGEST_LABEL || own.search(UNSPELLABLE) >= 0 || !taken.claim(own)) return true
    written.set(label, own)
    return false
  })
  const counts = new Map<string, number>()
  for (const label of others) {
    // `_`, as GFM numbers the references to a note with `-`.
    const base = shown(label).replace(UNSPELLABLE, '_') || '_'
    const stem = base.slice(0, LONGEST_LABEL - NUMBER_ROOM).replace(/[\ud800-\udbff]$/u, '')
    const key = folded(stem)
    let count = counts.get(key) ?? 1
    let own = base.length > LONGEST_LABEL ? stem : base
    while (!taken.claimGenerated(own)) own = `${stem}_${++count}`
    counts.set(key, count)
    written.set(label, own)
  }
  return written
}
