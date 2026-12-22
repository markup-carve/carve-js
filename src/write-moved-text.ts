// C2-W-117, C2-W-124: the text and comment fields of a group with a loss, each reported at its own path. Adjacent text
// reads back as one node (C2-A-040), and a line comment takes what follows it on its line (C2-I-024), so comparing node
// by node finds only the first field that changed. Both trees are written as one run of characters and aligned instead.
import { alignRuns } from './align-runs.ts'
import { type CommentNode, forEachSlot, isBreak, type Node, SOURCE_ORDER, type TextNode } from './ast.ts'
import { addFinding, type Diagnostic } from './diagnostics.ts'
import { parseWritten } from './write-readback.ts'
import { LINE_HOLDERS } from './write-trim.ts'
import { lose, type ReadbackWriter, type RepairWriter, type Writer } from './write-state.ts'

type Field = TextNode | CommentNode
type MovedWriter = RepairWriter & ReadbackWriter & Pick<Writer, 'lines'>

const TEXT = 0
const COMMENT = 1
const OTHER = 2
const LINE_FEED = 10
/** The characters that the start or end of a line, or the marks of a comment, take from a text. */
const LINE_CODES: ReadonlySet<number | undefined> = new Set([9, LINE_FEED, 13, 32, 37])
/** Stands before the value of a comment, so that an empty comment has a character too. */
const COMMENT_START = -1

function isBlank(code: number | undefined): boolean {
  return code === 32 || code === 9
}

function atomText(node: Node): string | null {
  if (node.type === 'include') return ''
  if (node.type === 'citation_group') return node.raw
  if (node.type === 'smart_punctuation') return node.source
  if (node.type === 'non_breaking_space') return '\u00a0'
  if (node.type === 'abbreviation') return node.key
  return 'value' in node && typeof node.value === 'string' ? node.value : null
}

/** The characters a tree gives in source order, each with its kind and the field it belongs to. */
class CharacterRun {
  readonly codes: number[] = []
  readonly kinds: number[] = []
  readonly owners: (Field | null)[] = []
  /** The blanks at the end of a line that the writer drops without a report (C2-W-151). */
  readonly ends: boolean[] = []
  /** The fields in a lost heading, paragraph or line, which stands for what the end of its line took (C2-W-124). */
  readonly covered = new Set<Field>()
  private inLostHolder = false
  private readonly lost: ReadonlySet<Node>

  constructor(nodes: readonly Node[], lost: ReadonlySet<Node>) {
    this.lost = lost
    this.addAll(nodes)
  }

  private add(value: string, kind: number, owner: Field | null): void {
    for (let at = 0; at < value.length; at++) this.addCode(value.charCodeAt(at), kind, owner)
  }

  private addCode(code: number, kind: number, owner: Field | null): void {
    this.codes.push(code)
    this.kinds.push(kind)
    this.owners.push(owner)
    if (this.inLostHolder && owner !== null) this.covered.add(owner)
    this.ends.push(false)
  }

  /** `holder`: the end of the list is the end of a line. */
  private addAll(nodes: readonly Node[], holder = false): void {
    nodes.forEach((node, at) => {
      this.addNode(node)
      const next = nodes[at + 1]
      if (node.type === 'text' && (next === undefined ? holder : next.type === 'soft_break')) this.markEnd(node)
    })
  }

  private addNode(node: Node): void {
    if (node.type === 'text') this.add(node.value, TEXT, node)
    else if (node.type === 'comment') {
      this.addCode(COMMENT_START, COMMENT, node)
      this.add(node.value, COMMENT, node)
    } else if (isBreak(node)) this.addCode(LINE_FEED, OTHER, null)
    else if (node.type === 'ruby') this.addRuby(node)
    else if (node.type === 'inline_extension' || node.type === 'block_extension') this.addExtension(node)
    else if (!this.addAtom(node)) this.addSlots(node)
  }

  /** The last text `owner` stands at the end of a line. */
  private markEnd(owner: TextNode): void {
    for (let at = this.codes.length - 1; this.owners[at] === owner && isBlank(this.codes[at]); at--) this.ends[at] = true
  }

  /** The nodes whose characters are no field of this report. Returns false for every other node. */
  private addAtom(node: Node): boolean {
    const spelled = atomText(node)
    if (spelled !== null) this.add(spelled, OTHER, null)
    return spelled !== null
  }

  private addRuby(node: Extract<Node, { type: 'ruby' }>): void {
    for (const pair of node.pairs) {
      this.addAll(pair.base)
      this.add('(', OTHER, null)
      this.addAll(pair.annotation)
      this.add(')', OTHER, null)
    }
  }

  private addExtension(node: Extract<Node, { type: 'inline_extension' | 'block_extension' }>): void {
    if (node.source !== undefined && !this.lost.has(node)) this.add(node.source.body, OTHER, null)
    else this.addAll(node.fallback ?? node.children)
  }

  private addSlots(node: Node): void {
    const holder = LINE_HOLDERS.has(node.type)
    const outer = this.inLostHolder
    if (holder) this.inLostHolder = this.lost.has(node)
    forEachSlot(node, (children, step) => {
      if (!step.startsWith('metadata/') && step !== 'short') this.addAll(children as readonly Node[], holder)
    }, SOURCE_ORDER)
    this.inLostHolder = outer
    // The end of a block ends its line.
    if (holder) this.addCode(LINE_FEED, OTHER, null)
  }
}

/** How the fields of the supplied tree read back. */
class FieldReadback {
  readonly changed = new Set<Field>()
  /** The fields that lost characters to a comment or to the end of a line, not to markup in a lost node. */
  readonly moved = new Set<Field>()
  /** The texts with a line feed that reads back as a break. */
  readonly broken = new Set<Field>()
  /** The comments that are no comment of the read tree. */
  readonly missing = new Set<Field>()
  private readonly written: CharacterRun
  private readonly read: CharacterRun

  constructor(written: CharacterRun, read: CharacterRun, targets: Int32Array) {
    this.written = written
    this.read = read
    targets.forEach((target, at) => this.compare(at, target))
    this.findJoinedComments(targets)
  }

  private compare(at: number, target: number): void {
    const owner = this.written.owners[at]
    if (owner === null || owner === undefined) return
    const kind = this.read.kinds[target]
    if (kind === this.written.kinds[at] || this.written.ends[at] === true) return
    this.changed.add(owner)
    const code = this.written.codes[at]
    if (kind === undefined && this.written.covered.has(owner)) return
    if (code === COMMENT_START) this.missing.add(owner)
    if (owner.type === 'comment' || kind === COMMENT || (kind === undefined && LINE_CODES.has(code))) this.moved.add(owner)
    else if (code === LINE_FEED) this.broken.add(owner)
  }

  /** A comment that also holds characters of another field has another value. */
  private findJoinedComments(targets: Int32Array): void {
    let start: Field | null = null
    let from = 0
    for (let at = 0; at < this.read.codes.length; at++) {
      if (this.read.kinds[at] !== COMMENT) continue
      // The targets that are not -1 ascend.
      while ((targets[from] ?? at) < at) from++
      const source = targets[from] === at ? this.written.owners[from] ?? null : null
      if (this.read.codes[at] === COMMENT_START) start = source
      else if (start !== null && source !== start) {
        this.changed.add(start)
        this.moved.add(start)
      }
    }
  }
}

/** Takes back the value losses of texts that read back as they were, unless no other loss of the group would stay. */
function dropIntactTexts(w: RepairWriter, from: number, changed: ReadonlySet<Node>, compared: ReadonlySet<Node | null>): void {
  const { steps } = w.losses
  const kept: [Diagnostic, Node | null][] = []
  const dropped: Node[] = []
  w.losses.entries.slice(from).forEach((entry, at) => {
    const node = w.losses.nodes[from + at] ?? null
    const intact = node?.type === 'text' && steps?.get(entry) === '/value' && compared.has(node) && !changed.has(node)
    if (intact) dropped.push(node)
    else kept.push([entry, node])
  })
  if (dropped.length === 0 || kept.length === 0) return
  for (const node of dropped) w.lost.delete(node)
  w.losses.entries.length = from
  w.losses.nodes.length = from
  for (const [entry, node] of kept) addFinding(w.losses, node, entry)
}

/** Whether `run` holds a text or a comment. */
function holdsFields(run: CharacterRun): boolean {
  return run.owners.some((owner) => owner !== null)
}

/**
 * Reports each text and comment of `group`, whose losses start at `from`, that its written lines read back with another
 * value. Returns the number of field losses it added.
 */
export function reportMovedText(w: MovedWriter, group: readonly Node[], first: boolean, from: number): number {
  const written = new CharacterRun(group, w.lost)
  if (!holdsFields(written)) return 0
  const parsed = parseWritten(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`)
  const read = new CharacterRun(parsed.children, new Set())
  const targets = alignRuns(written.codes, read.codes)
  if (targets === null) return 0
  const { changed, moved, broken, missing } = new FieldReadback(written, read, targets)
  dropIntactTexts(w, from, changed, new Set(written.owners))
  if (moved.size === 0) return 0
  const before = w.losses.entries.length
  for (const node of [...moved, ...broken]) lose(w, node, missing.has(node) ? null : 'value')
  return w.losses.entries.length - before - missing.size
}
