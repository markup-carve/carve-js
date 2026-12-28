// C2-W-117, C2-W-124: the text and comment fields of a group with a loss, each reported at its own path. Adjacent text
// reads back as one node (C2-A-040), and a line comment takes what follows it on its line (C2-I-024), so comparing node
// by node finds only the first field that changed. Both trees are written as one run of characters and aligned instead.
import { alignRuns } from './align-runs.ts'
import { pushAll } from './arrays.ts'
import { captionedFence, type CommentNode, type DocumentNode, forEachSlot, isBreak, type Node, SOURCE_ORDER, type TextNode } from './ast.ts'
import { addFinding, type Diagnostic } from './diagnostics.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { parseRepaired } from './write-readback.ts'
import { LINE_HOLDERS } from './write-trim.ts'
import { loseUnread, trimEnd, type ReadbackWriter, type RepairWriter, type Writer } from './write-state.ts'

type Field = TextNode | CommentNode
type SmartPunctuationNode = Extract<Node, { type: 'smart_punctuation' }>
type MovedWriter = RepairWriter & ReadbackWriter & Pick<Writer, 'lines'>

type ExtensionNode = Extract<Node, { type: 'inline_extension' | 'block_extension' }>
/** What a reader without the extension reads for the source form of a node. */
type CoreReader = (node: ExtensionNode) => Node | undefined

/** For each node, the steps of the fields that the writer left out. */
type OmittedFields = ReadonlyMap<Node, ReadonlySet<string>>

/** Characters of a group compared at most: each takes a place in four lists. */
const MAX_LENGTH = 200_000

const TEXT = 0
const COMMENT = 1
const OTHER = 2
const SMART = 3
const LINE_FEED = 10
/** The characters that the start or end of a line, or the marks of a comment, take from a text. */
const LINE_CODES: ReadonlySet<number | undefined> = new Set([9, LINE_FEED, 13, 32, 37])
/** Stands before the value of a comment, so that an empty comment has a character too. */
const COMMENT_START = -1
/** Stand around the content of a wrapper that is not lost, so that no character aligns across its edge. */
const WRAPPER_START = -2
const WRAPPER_END = -3
/** Stands for the value of a verbatim block, which gives no text. */
const VERBATIM = -4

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
  /** The smart punctuation that each character stands in. */
  readonly signs: (SmartPunctuationNode | null)[] = []
  /** The nodes with a structural loss, which the writer did not write in their own form. */
  private readonly lost: ReadonlySet<Node>
  /** The blanks at the end of a line that the writer drops without a report (C2-W-151). */
  readonly ends: boolean[] = []
  /** The fields in a lost heading, paragraph, line or snippet definition, which stands for what the end of its line took (C2-W-124). */
  readonly covered = new Set<Field>()
  private inLostHolder = false
  private inSource = false
  private sign: SmartPunctuationNode | null = null
  /** The run has more than `MAX_LENGTH` characters and stops there. */
  full = false
  private readonly readCore: CoreReader
  private readonly omitted: OmittedFields
  /** The names of the snippet definitions in this run, and of those that read back. */
  readonly snippets = new Set<string>()
  private readonly readSnippets: ReadonlySet<string>

  constructor(nodes: readonly Node[], readCore: CoreReader, lost: ReadonlySet<Node> = new Set(), omitted: OmittedFields = new Map(),
    readSnippets: ReadonlySet<string> = new Set()) {
    this.readCore = readCore
    this.lost = lost
    this.readSnippets = readSnippets
    this.omitted = omitted
    this.addAll(nodes)
  }

  private add(value: string, kind: number, owner: Field | null): void {
    for (let at = 0; at < value.length && !this.full; at++) this.addCode(value.charCodeAt(at), kind, owner)
  }

  private addCode(code: number, kind: number, field: Field | null): void {
    if (this.codes.length === MAX_LENGTH) this.full = true
    if (this.full) return
    const owner = this.inSource ? null : field
    this.codes.push(code)
    this.kinds.push(kind)
    this.owners.push(owner)
    this.signs.push(this.sign)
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
      // The writer reports and drops the spaces at the end of a line comment.
      this.add(node.form === 'line' ? trimEnd(node.value) : node.value, COMMENT, node)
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
    if (node.type === 'code_block' || node.type === 'raw_block') {
      this.addCode(VERBATIM, OTHER, null)
      this.addSlots(node)
    } else if (node.type === 'smart_punctuation') {
      this.sign = node
      this.add(node.source, SMART, null)
      this.sign = null
    } else if (spelled !== null) this.add(spelled, OTHER, null)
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

  private addExtension(node: ExtensionNode): void {
    if (node.source !== undefined && !this.lost.has(node)) this.addSource(node)
    else this.addWrapped(node, () => this.addAll(node.fallback ?? node.children))
  }

  /** A source form reads back as a core node, whose content is no field of the supplied tree. */
  private addSource(node: ExtensionNode): void {
    const core = this.readCore(node)
    const outer = this.inSource
    this.inSource = true
    // The host writes the caption of a claimed fence from its fallback, so its texts are fields.
    if (core?.type === 'code_block') this.addCode(VERBATIM, OTHER, null)
    else if (core !== undefined) this.addNode(core)
    this.inSource = outer
    const caption = captionedFence(node)?.caption
    if (caption !== undefined) this.addNode(caption)
  }

  private addWrapped(node: Node, addContent: () => void): void {
    const intact = !this.lost.has(node)
    if (intact) this.addCode(WRAPPER_START, OTHER, null)
    addContent()
    if (intact) this.addCode(WRAPPER_END, OTHER, null)
  }

  private addSlots(node: Node): void {
    const holder = LINE_HOLDERS.has(node.type)
    const omitted = this.omitted.get(node)
    const addContent = () => forEachSlot(node, (children, step) => {
      if (!isWrittenSlot(node, step) || step.startsWith('metadata/') || step === 'short') return
      if (omitted?.has(`/${step.split('/')[0]}`) === true) return
      this.addAll(children, holder)
    }, SOURCE_ORDER)
    const outer = this.inLostHolder
    if (node.type === 'snippet_definition') {
      this.snippets.add(node.name)
      // A definition whose value changed is reported, but reads back.
      this.inLostHolder = this.lost.has(node) && !this.readSnippets.has(node.name)
    } else if (holder) {
      this.inLostHolder = this.lost.has(node)
    }
    if (holder) addContent()
    else this.addWrapped(node, addContent)
    this.inLostHolder = outer
    if (!holder) return
    // The end of a block ends its line.
    this.addCode(LINE_FEED, OTHER, null)
  }
}

/** How the fields of the supplied tree read back. */
class FieldReadback {
  readonly changed = new Set<Field>()
  /** The texts with characters that read back as smart punctuation. */
  readonly smart = new Set<Field>()
  /** The smart punctuation of the read tree that holds characters of a text. */
  readonly falseSigns = new Set<Node>()
  /** The smart punctuation of the supplied tree with characters that read back as a text. */
  readonly lostSigns = new Set<Node>()
  /** The fields that lost characters to a comment or to the end of a line, not to markup in a lost node. */
  readonly moved = new Set<Field>()
  /** The texts with a line feed that reads back as a break. */
  readonly broken = new Set<Field>()
  /** The comments that are no comment of the read tree. */
  readonly missing = new Set<Field>()
  /** The texts whose neighbors do not read back next to them, so that their characters can belong to another field. */
  readonly unsure = new Set<Field>()
  private readonly written: CharacterRun
  private readonly read: CharacterRun

  constructor(written: CharacterRun, read: CharacterRun, targets: Int32Array) {
    this.written = written
    this.read = read
    targets.forEach((target, at) => {
      this.compare(at, target)
      const sign = written.signs[at]
      if (sign && read.kinds[target] === TEXT) this.lostSigns.add(sign)
      this.checkNeighbors(at, target, targets)
    })
    this.findJoinedComments(targets)
  }

  private checkNeighbors(at: number, target: number, targets: Int32Array): void {
    const owner = this.written.owners[at]
    if (owner === null || owner === undefined) return
    const next = targets[at + 1] ?? this.read.codes.length
    if ((targets[at - 1] ?? -1) !== target - 1 || next !== target + 1) this.unsure.add(owner)
  }

  private compare(at: number, target: number): void {
    const owner = this.written.owners[at]
    const kind = this.read.kinds[target]
    if (owner === null || owner === undefined) return
    if (kind === this.written.kinds[at] || this.written.ends[at] === true) return
    this.changed.add(owner)
    if (kind === SMART && owner.type === 'text') this.addFalseSign(owner, this.read.signs[target])
    const code = this.written.codes[at]
    if (kind === undefined && this.written.covered.has(owner)) return
    if (code === COMMENT_START) this.missing.add(owner)
    if (owner.type === 'comment' || kind === COMMENT || (kind === undefined && LINE_CODES.has(code))) this.moved.add(owner)
    else if (code === LINE_FEED) this.broken.add(owner)
  }

  private addFalseSign(owner: TextNode, sign: Node | null | undefined): void {
    this.smart.add(owner)
    if (sign) this.falseSigns.add(sign)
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

/**
 * Takes back the value losses of the texts in `compared` that surely read back as they were, unless no other loss stays.
 * A text of `repaired` had changed characters before its last write, so having none now is sure enough, also for the loss of
 * the whole text.
 */
function dropIntactTexts(w: RepairWriter, from: number, { changed, unsure }: FieldReadback, compared: ReadonlySet<Node | null>,
  repaired: ReadonlySet<Node>): void {
  const { steps } = w.losses
  const kept: [Diagnostic, Node | null][] = []
  const dropped: [Node, string | null][] = []
  w.losses.entries.slice(from).forEach((entry, at) => {
    const node = w.losses.nodes[from + at] ?? null
    const isValue = steps?.get(entry) === '/value'
    const isIntact = node?.type === 'text' && compared.has(node) && !changed.has(node) &&
      (repaired.has(node) ? isValue || entry.code === 'structure-unspellable' : isValue && !unsure.has(node))
    if (isIntact) dropped.push([node, isValue ? 'value' : null])
    else kept.push([entry, node])
  })
  if (dropped.length === 0 || kept.length === 0) return
  for (const [node, place] of dropped) w.lost.drop(node, place)
  w.losses.entries.length = from
  w.losses.nodes.length = from
  for (const [entry, node] of kept) addFinding(w.losses, node, entry)
}

/** The fields of each node that a loss since `from` names: the writer left them out. */
function omittedFields(w: RepairWriter, from: number): OmittedFields {
  const omitted = new Map<Node, Set<string>>()
  w.losses.entries.slice(from).forEach((entry, at) => {
    const node = w.losses.nodes[from + at]
    const step = w.losses.steps?.get(entry)
    if (node && step !== undefined) omitted.set(node, (omitted.get(node) ?? new Set()).add(step))
  })
  return omitted
}

/** Whether a text or a comment stands in `nodes`. */
function holdsFields(nodes: readonly Node[]): boolean {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text' || node.type === 'comment') return true
    if (node.type === 'inline_extension' || node.type === 'block_extension') pushAll(pending, node.fallback ?? [])
    forEachSlot(node, (children) => pushAll(pending, children))
  }
  return false
}

/** How the fields of a group read back from its written lines. */
interface GroupReadback {
  readonly parsed: DocumentNode
  readonly fields: ReadonlySet<Field | null>
  readonly readback: FieldReadback
}

/** Aligns `group`, whose losses start at `from`, with its written lines. Null where they cannot be compared. */
function alignGroup(w: MovedWriter, group: readonly Node[], first: boolean, from: number, readCore: CoreReader): GroupReadback | null {
  if (!holdsFields(group)) return null
  const structural = w.losses.nodes.slice(from).filter((node, at): node is Node =>
    node !== null && w.losses.entries[from + at]?.code === 'structure-unspellable')
  // The loss of the document stands for all of it.
  if (structural.some(({ type }) => type === 'document')) return null
  const parsed = parseRepaired(w, `${first ? '' : '\n'}${w.lines.join('\n')}\n`)
  const read = new CharacterRun(parsed.children, readCore)
  const written = new CharacterRun(group, readCore, new Set(structural), omittedFields(w, from), read.snippets)
  if (written.full || read.full) return null
  const targets = alignRuns(written.codes, read.codes)
  if (targets === null) return null
  return { parsed, fields: new Set(written.owners), readback: new FieldReadback(written, read, targets) }
}

/** The texts of a group that its written lines do not give back as text, those that give smart punctuation, and the readback. */
export interface ChangedTexts {
  readonly texts: ReadonlySet<Node>
  readonly smart: ReadonlySet<Node>
  /** The smart punctuation of `parsed` that these texts give, which can stand in for a lost one of the group. */
  readonly falseSigns: ReadonlySet<Node>
  /** The smart punctuation of the group that `parsed` gives as a text. */
  readonly lostSigns: ReadonlySet<Node>
  readonly parsed: DocumentNode
}

/** The changed texts of `group`, whose losses start at `from`. Null where they cannot be compared. */
export function changedTexts(w: MovedWriter, group: readonly Node[], first: boolean, from: number,
  readCore: CoreReader): ChangedTexts | null {
  const aligned = alignGroup(w, group, first, from, readCore)
  if (aligned === null) return null
  const { changed, smart, falseSigns, lostSigns } = aligned.readback
  return { texts: new Set([...changed].filter(({ type }) => type === 'text')), smart, falseSigns, lostSigns,
    parsed: aligned.parsed }
}

/**
 * Reports each text and comment of `group`, whose losses start at `from`, that its written lines read back with another
 * value, and adds the fields it compared to `compared`. Returns the number of field losses it added.
 */
export function reportMovedText(w: MovedWriter, group: readonly Node[], first: boolean, from: number, readCore: CoreReader,
  compared: Set<Node>, repaired: ReadonlySet<Node> = new Set()): number {
  const aligned = alignGroup(w, group, first, from, readCore)
  if (aligned === null) return 0
  const { fields, readback } = aligned
  dropIntactTexts(w, from, readback, fields, repaired)
  const { moved, broken, missing } = readback
  // `loseChangedTexts` names a text that only holds a line feed.
  for (const field of fields) if (field !== null && (moved.size > 0 || !broken.has(field))) compared.add(field)
  if (moved.size === 0) return 0
  const before = w.losses.entries.length
  for (const node of [...moved, ...broken]) loseUnread(w, node, missing.has(node) ? null : 'value')
  return w.losses.entries.slice(before).filter(({ code }) => code === 'field-unspellable').length
}
