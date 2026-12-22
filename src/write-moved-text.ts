// C2-W-117, C2-W-124: the text and comment fields of a group with a loss, each reported at its own path. Adjacent text
// reads back as one node (C2-A-040), and a line comment takes what follows it on its line (C2-I-024), so comparing node
// by node finds only the first field that changed. Both trees are written as one run of characters and aligned instead.
import { alignRuns } from './align-runs.ts'
import { type CommentNode, forEachSlot, isBreak, type Node, SOURCE_ORDER, type TextNode } from './ast.ts'
import { parseWritten } from './write-readback.ts'
import { lose, type ReadbackWriter, type RepairWriter, type Writer } from './write-state.ts'

type Field = TextNode | CommentNode
type MovedWriter = RepairWriter & ReadbackWriter & Pick<Writer, 'lines'>

const TEXT = 0
const COMMENT = 1
const OTHER = 2
const LINE_FEED = 10
/** Stands before the value of a comment, so that an empty comment has a character too. */
const COMMENT_START = -1

/** The characters a tree gives in source order, each with its kind and the field it belongs to. */
class CharacterRun {
  readonly codes: number[] = []
  readonly kinds: number[] = []
  readonly owners: (Field | null)[] = []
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
  }

  private addAll(nodes: readonly Node[]): void {
    for (const node of nodes) this.addNode(node)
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

  /** The nodes whose characters are no field of this report. Returns false for every other node. */
  private addAtom(node: Node): boolean {
    if (node.type === 'include') return true
    const spelled = node.type === 'citation_group' ? node.raw
      : node.type === 'smart_punctuation' ? node.source
        : node.type === 'non_breaking_space' ? '\u00a0'
          : node.type === 'abbreviation' ? node.key
            : 'value' in node && typeof node.value === 'string' ? node.value : null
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
    forEachSlot(node, (children, step) => {
      if (!step.startsWith('metadata/')) this.addAll(children as readonly Node[])
    }, SOURCE_ORDER)
    // The end of a block ends its line.
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'line') this.addCode(LINE_FEED, OTHER, null)
  }
}

/** How the fields of the supplied tree read back. */
class FieldReadback {
  readonly changed = new Set<Field>()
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
    const kept = target >= 0 && this.read.kinds[target] === this.written.kinds[at]
    if (kept) return
    this.changed.add(owner)
    if (this.written.codes[at] === COMMENT_START) this.missing.add(owner)
  }

  /** A comment that also holds characters of another field has another value. */
  private findJoinedComments(targets: Int32Array): void {
    const sources = new Map<number, Field | null>()
    targets.forEach((target, at) => { if (target >= 0) sources.set(target, this.written.owners[at] ?? null) })
    let start: Field | null = null
    for (let at = 0; at < this.read.codes.length; at++) {
      if (this.read.kinds[at] !== COMMENT) continue
      const source = sources.get(at) ?? null
      if (this.read.codes[at] === COMMENT_START) start = source
      else if (start !== null && source !== start) this.changed.add(start)
    }
  }
}

/** Takes back the value losses of texts that read back as they were, unless no other loss of the group would stay. */
function dropIntactTexts(w: RepairWriter, from: number, changed: ReadonlySet<Node>, compared: ReadonlySet<Node | null>): void {
  const { entries, nodes, steps } = w.losses
  const intact = (at: number): boolean => {
    const node = nodes[at]
    return node?.type === 'text' && steps?.get(entries[at]!) === '/value' && compared.has(node) && !changed.has(node)
  }
  const kept = entries.map((_, at) => at).filter((at) => at < from || !intact(at))
  if (kept.length === entries.length || kept.length === from) return
  for (let at = from; at < entries.length; at++) if (intact(at)) w.lost.delete(nodes[at]!)
  w.losses.entries = kept.map((at) => entries[at]!)
  w.losses.nodes = kept.map((at) => nodes[at]!)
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
  const { changed, missing } = new FieldReadback(written, read, targets)
  dropIntactTexts(w, from, changed, new Set(written.owners))
  const before = w.losses.entries.length
  for (const node of changed) lose(w, node, missing.has(node) ? null : 'value')
  return w.losses.entries.length - before - missing.size
}
