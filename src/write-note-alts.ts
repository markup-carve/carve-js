// C2-W-005, C2-W-097: beside an open `^[` an alt text can read back in a form that does not read back in the image alone,
// so `imageAlt` wrote a later one of its forms. Here the earlier ones are tested where the image stands (carve#8700).
import { treesEqual } from './ast-json.ts'
import { pushAll } from './arrays.ts'
import {
  childNodes, type DocumentNode, type ImageNode, inlineTitleOf, isInlineParent, type Node, withoutCaption, writtenCaption,
} from './ast.ts'
import { ByteCursor } from './positions.ts'
import { parseChunk } from './write-readback.ts'
import type { Writer } from './write-state.ts'

/** The parses of one group at most, so the work stays linear in its length (C2-W-010). */
const MAX_ROUNDS = 64
const OPEN_NOTE = /\^\\?\[/u
const IMAGE_OPEN = '!['

/** The forms of an alt text, the one of C2-W-097 first, and a form as the place of the image needs it. */
export interface AltSpelling {
  forms: (alt: string) => string[]
  inPlace: (alt: string, inCell: boolean) => string
}

/** One change of the written source, by its string offsets. */
interface Edit { start: number, end: number, text: string }
type Edits = readonly Edit[]
/** What replaces one written alt text for each form before the written one, in the order of C2-W-005. */
interface Candidates { named: Edits, later: readonly Edits[] }

/**
 * Writes the alt texts of the group in `w.lines` in the first form that reads back beside an open note. `fits` says whether
 * the repair budget has room for that many more parses of the group (C2-W-133).
 */
export function nameAltForms(w: Writer, first: boolean, spelling: AltSpelling, fits: (parses: number) => boolean): void {
  if (!w.otherAltForm) return
  w.otherAltForm = false
  const lead = first ? '' : '\n'
  const source = `${lead}${w.lines.join('\n')}\n`
  const note = source.search(OPEN_NOTE)
  if (note < 0 || !fits(1)) return
  const named = new NoteAlts(w, source, note, spelling).settle(fits)
  if (named !== source) w.lines = named.slice(lead.length, -1).split('\n')
}

class NoteAlts {
  private readonly w: Writer
  private readonly source: string
  private readonly tree: DocumentNode
  private readonly leaves: readonly Node[]
  private readonly trials = new Map<number, LeafTrials>()

  constructor(w: Writer, source: string, note: number, spelling: AltSpelling) {
    this.w = w
    this.source = source
    this.tree = parseChunk(w, source)
    this.leaves = this.leavesOf(this.tree)
    const places = new AltPlaces(source, note, spelling)
    for (const [index, leaf] of this.leaves.entries()) {
      const alts = imagesBelow(leaf, w.facts !== null).flatMap((image) => places.candidates(image))
      if (alts.length > 0) this.trials.set(index, new LeafTrials(leaf, alts))
    }
  }

  settle(fits: (parses: number) => boolean): string {
    let open = [...this.trials]
    // One parse is kept back for the comparison of the whole group.
    for (let round = 0; round < MAX_ROUNDS && open.length > 0 && fits(2); round++) {
      const read = this.leavesOf(parseChunk(this.w, this.edited((leaf) => leaf.trial ?? leaf.settled)))
      for (const [index, leaf] of open) {
        const now = read.length === this.leaves.length ? read[index] : undefined
        leaf.answer(now !== undefined && treesEqual(now, leaf.node))
      }
      open = open.filter(([, leaf]) => leaf.trial !== null)
    }
    const result = this.edited((leaf) => leaf.settled)
    // A leaf may define what another one refers to, so the whole group is compared too.
    return result === this.source || treesEqual(parseChunk(this.w, result), this.tree) ? result : this.source
  }

  /** The leaf blocks below `node`, with a title as a paragraph. The columns of an aligned table are padded for the forms that stand. */
  private leavesOf(node: Node): Node[] {
    const caption = writtenCaption(node)
    const title = inlineTitleOf(node)
    const leaves: Node[] = title === undefined ? [] : [{ type: 'paragraph', children: title }]
    if (isInlineParent(node)) leaves.push(caption === undefined ? node : withoutCaption(node))
    else if (node.type !== 'table' || !this.w.alignTables) for (const child of childNodes(node)) pushAll(leaves, this.leavesOf(child))
    if (caption !== undefined) pushAll(leaves, this.leavesOf(caption))
    return leaves
  }

  private edited(editsOf: (leaf: LeafTrials) => Edits): string {
    let out = ''
    let from = 0
    for (const { start, end, text } of [...this.trials.values()].flatMap(editsOf).sort((a, b) => a.start - b.start)) {
      out += this.source.slice(from, start) + text
      from = end
    }
    return out + this.source.slice(from)
  }
}

/** The trials of one leaf: the named form of every alt, of each half where that does not read back, then the forms of one alt. */
class LeafTrials {
  readonly node: Node
  /** What read back so far. */
  settled: Edits = []
  /** What the next parse tests, null where the leaf is done. */
  trial: Edits | null
  private readonly trials: Generator<Edits, void, boolean>

  constructor(node: Node, alts: readonly Candidates[]) {
    this.node = node
    this.trials = this.run(alts)
    this.trial = this.trials.next(false).value ?? null
  }

  answer(readsBack: boolean): void {
    this.trial = this.trials.next(readsBack).value ?? null
  }

  private* run(alts: readonly Candidates[]): Generator<Edits, void, boolean> {
    const pending = [alts]
    for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
      if (yield* this.test(part.flatMap(({ named }) => named))) continue
      if (part.length === 1) {
        for (const form of part.flatMap(({ later }) => later)) if (yield* this.test(form)) break
        continue
      }
      const half = part.length >> 1
      pending.push(part.slice(half), part.slice(0, half))
    }
  }

  private* test(edits: Edits): Generator<Edits, boolean, boolean> {
    const next = [...this.settled, ...edits]
    const readsBack = yield next
    if (readsBack) this.settled = next
    return readsBack
  }
}

/** The images below `leaf`. With `isRaw` none in a reference, which then keeps its raw text (C2-W-075). */
function imagesBelow(leaf: Node, isRaw: boolean): ImageNode[] {
  return childNodes(leaf).flatMap((node) => {
    if (isRaw && 'refForm' in node && node.refForm !== undefined) return []
    return node.type === 'image' ? [node] : imagesBelow(node, isRaw)
  })
}

class AltPlaces {
  private readonly source: string
  private readonly note: number
  private readonly spelling: AltSpelling
  private readonly cursor: ByteCursor

  constructor(source: string, note: number, spelling: AltSpelling) {
    this.source = source
    this.note = note
    this.spelling = spelling
    this.cursor = new ByteCursor(source)
  }

  /** The forms before the written one, none where the image ends before the note. */
  candidates(image: ImageNode): Candidates[] {
    if (image.pos === undefined) return []
    const start = this.cursor.stringOffset(image.pos.startOffset) + IMAGE_OPEN.length
    if (this.cursor.stringOffset(image.pos.endOffset) <= this.note) return []
    const forms = this.spelling.forms(image.alt ?? '')
    for (const inCell of [false, true]) {
      const spelled = [...new Set(forms.map((form) => this.spelling.inPlace(form, inCell)))]
      for (const [at, form] of spelled.entries()) {
        const lines = writtenLines(this.source, start, form)
        if (lines === null) continue
        const [named, ...later] = spelled.slice(0, at).map((other) => replaced(lines, other))
        return named === undefined ? [] : [{ named, later }]
      }
    }
    return []
  }
}

/** Where `line` starts from `at` behind quote marks and spaces, or -1. A search of the whole source would run once for each image. */
function behindQuotes(source: string, at: number, line: string): number {
  let end = at
  while (source[end] === ' ' || source[end] === '>') end++
  const place = source.slice(at, end + line.length).indexOf(line)
  return place < 0 ? -1 : at + place
}

/** Where each line of the alt text `form` stands from `start` of `source`, behind the marks of its quotes, or null. */
function writtenLines(source: string, start: number, form: string): [number, number][] | null {
  const found: [number, number][] = []
  const lines = `${form}]`.split('\n')
  let at = start
  for (const [index, line] of lines.entries()) {
    const last = index === lines.length - 1
    const place = index === 0 ? at : behindQuotes(source, at, line)
    if (place < 0 || !source.startsWith(line, place)) return null
    const end = place + line.length
    if (!last && source[end] !== '\n') return null
    found.push([place, last ? end - 1 : end])
    at = end + 1
  }
  return found
}

function replaced(lines: readonly [number, number][], form: string): Edits {
  const texts = form.split('\n')
  return lines.map(([start, end], index) => ({ start, end, text: texts[index] ?? '' }))
}
