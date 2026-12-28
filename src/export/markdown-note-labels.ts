// The footnote labels of the Markdown export, where GFM reads fewer labels than Carve.
import type { FootnoteNode } from '../ast.ts'
import { type Exporter, footnoteDefinitions, stripBidi } from './common.ts'
import { collectNoteLabels } from './note-labels.ts'

/** What GitHub or CommonMark does not read inside a footnote label, and the controls the export drops. */
const UNSPELLABLE = /[ \t\r\n[\]\\`&<>\u007f-\u009f]/u
const LONGEST_LABEL = 999

/** Whether the label has at most `LONGEST_LABEL` code points. */
function isShort(label: string): boolean {
  if (label.length <= LONGEST_LABEL) return true
  return label.length <= 2 * LONGEST_LABEL && [...label].length <= LONGEST_LABEL
}

/** Whether GFM reads the label, and the export writes all of it. */
function isSpellable(label: string): boolean {
  return label !== '' && isShort(label) && !UNSPELLABLE.test(label) && stripBidi(label) === label
}

/**
 * C2-N-098: the label the export writes for each label of a note. One GFM reads as Carve does stays. Any other one, and
 * the later of two that differ only in case (C2-I-079), becomes `note_1`, `note_2` and so on.
 */
export function gfmNoteLabels(x: Exporter): Map<string, string> {
  const definitions = footnoteDefinitions(x)
  const labelOf = (note: FootnoteNode): string => x.notes?.labelOf(note) ?? note.key
  const labels = replaceLabels(definitions.map(labelOf))
  if ([...labels].every(([label, written]) => label === written)) return labels
  // The order of first reference takes a walk of its own, and only a replaced label depends on it.
  const written = new Set(definitions)
  return replaceLabels((x.notes ?? collectNoteLabels(x)).ordered.filter((note) => written.has(note)).map(labelOf))
}

function replaceLabels(labels: readonly string[]): Map<string, string> {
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
