// C2-W-125 case eight, C2-I-089: the complete candidate for a leaf in which a text `^[` keeps the caret pair of a collapsed
// reference ordinary. The key of that reference spells its caret, so only the text around it can take a backslash.
import { childNodes, type Node, type TextNode } from './ast.ts'
import { collapsedReferenceTexts } from './write-lint.ts'
import { holdsCaretPair } from './write-pending-note.ts'
import type { Writer } from './write-state.ts'
import { textsBelow } from './write-text-nodes.ts'
import { BRACKETED, BRACKET_CLOSE, BRACKET_OPEN, NOTE_OPEN, isBracketMark } from './write-tables.ts'

const NOTE_MARKS = '[]^'

type Escape = [TextNode, number]

/** The bracket escapes of the texts in `texts`, which replace the ones they have. */
interface NoteForm {
  readonly texts: ReadonlySet<TextNode>
  readonly escapes: readonly Escape[]
  /** How many text `^[` stay bare. */
  readonly kept: number
}

/**
 * Which text `^[` stay bare: `all` that have a caret pair behind them, as in the bulk candidate, or only the `nearest` one
 * before each pair. The bare parse reports the others, so the reported-openers-only fallback escapes them.
 */
type KeptNotes = 'all' | 'nearest'
type Places = ReadonlyMap<TextNode, ReadonlySet<number>>

function isLabel(node: Node): boolean {
  return node.type === 'link' && (node.refForm === 'collapsed' || node.refForm === 'shortcut')
}

function holdsBracket(node: Node): boolean {
  return textsBelow(node).some((text) => /[[\]]/u.test(text.value))
}

/** Whether a bracket pair that ends at `value[at]` would take what follows as its tail, label or attributes. */
function takesNext(value: string, at: number, next: Node | undefined): boolean {
  const behind = value[at + 1]
  if (behind !== undefined) return '([{'.includes(behind)
  return next !== undefined && BRACKETED.has(next.type)
}

/** The bracket of each text `^[` in `children` that stays bare for one of the caret pairs that `isPair` names. */
function keptNotes(children: readonly Node[], isPair: (node: Node) => boolean, keep: KeptNotes): Places {
  const kept = new Map<TextNode, Set<number>>()
  let pending: Escape[] = []
  for (const child of children) {
    if (child.type === 'text') {
      for (const { index } of child.value.matchAll(/\^\[/gu)) pending.push([child, index + 1])
    } else if (isPair(child)) {
      for (const [text, at] of keep === 'all' ? pending : pending.slice(-1)) kept.set(text, (kept.get(text) ?? new Set<number>()).add(at))
      pending = []
    }
  }
  return kept
}

/** Whether a text `^[` stands behind the last caret pair of `children`. */
function opensLateNote(children: readonly Node[], isPair: (node: Node) => boolean): boolean {
  let late = false
  for (const child of children) {
    if (child.type === 'text') late ||= child.value.includes(NOTE_OPEN)
    else if (isPair(child)) late = false
  }
  return late
}

/** Reads the texts of one leaf with the bracket stack of C2-I-089. */
class NoteScan {
  readonly escapes: Escape[] = []
  readonly texts = new Set<TextNode>()
  /** For each open bracket, whether it is the one of a `^[` that stays bare. */
  private readonly open: boolean[] = []
  private readonly children: readonly Node[]
  private readonly bare: Places

  constructor(children: readonly Node[], bare: Places) {
    this.children = children
    this.bare = bare
  }

  get kept(): number {
    return [...this.bare.values()].reduce((sum, places) => sum + places.size, 0)
  }

  run(): NoteForm {
    this.children.forEach((child, index) => {
      if (child.type === 'text') this.read(child, index)
    })
    return this
  }

  private read(text: TextNode, index: number): void {
    this.texts.add(text)
    const { value } = text
    for (let at = 0; at < value.length; at++) {
      const mark = value[at]
      if (!isBracketMark(mark)) continue
      if (mark === BRACKET_CLOSE) this.close(text, at, this.children[index + 1])
      else this.push(text, at)
    }
  }

  private push(text: TextNode, at: number): void {
    const stays = this.bare.get(text)?.has(at) === true
    // C2-W-088: the opener of a kind is the first character of each run.
    if (stays || text.value[at - 1] === BRACKET_OPEN) this.open.push(stays)
    else this.escapes.push([text, at])
  }

  private close(text: TextNode, at: number, next: Node | undefined): void {
    const top = this.open.at(-1)
    if (top === undefined) return
    if (!top) this.open.pop()
    if (top || takesNext(text.value, at, next)) this.escapes.push([text, at])
  }
}

/** Whether the rounds escaped a bracket or a caret in `leaf`: a leaf whose bare text reads back has none (C2-W-088). */
function holdsNoteEscape(w: Writer, leaf: Node): boolean {
  return textsBelow(leaf).some((text) => w.escapes.get(text)?.some((at) => NOTE_MARKS.includes(text.value[at] ?? ' ')))
}

function leafForm(w: Writer, leaf: Node, keep: KeptNotes): NoteForm | null {
  if (!holdsNoteEscape(w, leaf)) return null
  const children = childNodes(leaf)
  const pairs = w.caretPairs
  const isPair = (child: Node): boolean => isLabel(child) && holdsCaretPair(pairs, child)
  const bare = keptNotes(children, isPair, keep)
  // Where every opener stays bare, the bare parse reports none, and the rounds place the escapes of the others.
  if (bare.size === 0 || !opensLateNote(children, isPair)) return null
  // A bracket in another node pairs in ways that only the rounds follow.
  if (children.some((child) => child.type !== 'text' && !isLabel(child) && holdsBracket(child))) return null
  return new NoteScan(children, bare).run()
}

/** Takes the bracket escapes off the texts and the reference labels of `leaves`, whose places a form decides anew. */
function clearNoteEscapes(w: Writer, leaves: readonly Node[], forms: readonly NoteForm[]): void {
  for (const text of [...forms.flatMap((form) => [...form.texts]), ...collapsedReferenceTexts(leaves).keys()]) {
    const others = w.escapes.get(text)?.filter((at) => !NOTE_MARKS.includes(text.value[at] ?? ' '))
    if (others !== undefined) w.escapes.set(text, others)
  }
}

/**
 * Tries the forms of case eight on the leaf blocks of a group whose bulk candidate did not read back. `trial` clears the
 * escapes that a form replaces, places those of the form, and returns whether the group is settled with them; otherwise
 * it leaves the group as before.
 */
export function settleNoteForm(w: Writer, leaves: readonly Node[],
  trial: (clear: () => void, escapes: readonly Escape[]) => boolean): boolean {
  let last = 0
  for (const keep of ['all', 'nearest'] as const) {
    const formed: Node[] = []
    const forms = leaves.flatMap((leaf) => {
      const form = leafForm(w, leaf, keep)
      if (form === null) return []
      formed.push(leaf)
      return form
    })
    const kept = forms.reduce((sum, form) => sum + form.kept, 0)
    if (kept === last) return false
    last = kept
    if (trial(() => clearNoteEscapes(w, formed, forms), forms.flatMap((form) => form.escapes))) return true
  }
  return false
}

/** Case eight moves the escape from a link's leading caret to the early closer of the text note. */
export function dropCaseEightCaret(w: Pick<Writer, 'caseEightLinks' | 'escapes'>): void {
  for (const link of w.caseEightLinks) {
    if (link.type !== 'link') continue
    const text = link.children[0]
    if (text?.type !== 'text') continue
    const placed = w.escapes.get(text)
    if (placed?.includes(0)) w.escapes.set(text, placed.filter((at) => at !== 0))
  }
}
