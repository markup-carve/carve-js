// The footnote labels of the Markdown export, where GFM reads fewer labels than Carve.
import { stripBidi } from './common.ts'
import { clean } from './markdown-inline.ts'

/** What GitHub or CommonMark does not read inside a footnote label: spaces, brackets, code, escapes and HTML. */
const UNSPELLABLE = /[ \t\r\n[\]\\`&<>]/u
const LONGEST_LABEL = 999

/** Whether GFM reads the label, and the export writes all of it. */
function isSpellable(label: string): boolean {
  return label !== '' && label.length <= LONGEST_LABEL && !UNSPELLABLE.test(label) && stripBidi(clean(label)) === label
}

/**
 * The label the export writes for each of `labels`, in the order of the definitions. A label GFM reads as Carve does
 * stays. Any other one, and the later of two that differ only in case (C2-I-079), becomes `note_1`, `note_2` and so on.
 */
export function gfmNoteLabels(labels: readonly string[]): Map<string, string> {
  const written = new Map<string, string>()
  const kept = new Set<string>()
  /** What stands between `note` and `_1` in the kept labels: nothing or a number. */
  const used = new Set<string>()
  const others: string[] = []
  for (const label of labels) {
    const key = label.toLowerCase().toUpperCase()
    if (!isSpellable(label) || kept.has(key)) {
      others.push(label)
      continue
    }
    kept.add(key)
    written.set(label, label)
    const series = /^NOTE(\d*)_\d/u.exec(key)?.[1]
    if (series !== undefined) used.add(series)
  }
  // No kept label starts like a generated one, so none equals it or the id `note_1-2` GFM gives its second reference.
  let series = ''
  for (let next = 2; used.has(series); next++) series = String(next)
  others.forEach((label, at) => written.set(label, `note${series}_${at + 1}`))
  return written
}
