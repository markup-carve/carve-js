// Parser fixes of djot.js main that 0.3.2, the last release, lacks. Each patch mirrors one upstream commit on the
// pinned 0.3.2 internals (the library exports neither its block specs nor its inline matchers), and installs once.
import { parseEvents as parseDjotEvents } from '@djot/djot'

interface Match { startpos: number, endpos: number, annot: string }
interface Opener { startpos: number, endpos: number, annot: string, matchIndex?: number }
type Matcher = (self: Inline, pos: number, endpos: number) => number | null
interface Inline {
  subject: string
  matches: Match[]
  openers: Record<string, Opener[] | undefined>
  matchers: Record<number, Matcher>
  destination: boolean
  allowAttributes: boolean
  attributeStart: number | null
  attributeSlices: unknown[] | null
  verbatimType: string
  addMatch: (startpos: number, endpos: number, annot: string, matchIndex?: number) => void
  addOpener: (key: string, startpos: number, endpos: number, annot: string) => void
  reparseAttributes: () => void
  carvePendingSpan?: PendingSpan | undefined
}
interface PendingSpan { open: number, close: number, brace: number }
interface ListContainer { name: string, extra: { indent: number, styles?: string[], carveBullet?: string } }
interface BlockSpec { name: string, open: (spec: BlockSpec) => boolean, continue: (container: ListContainer) => boolean }
interface Found { startpos: number, endpos: number, captures: string[] }
interface Block {
  subject: string
  pos: number
  indent: number
  startline: number
  starteol: number
  specs: BlockSpec[]
  containers: ListContainer[]
  tip: () => ListContainer | undefined
  find: (pattern: RegExp) => Found | null
  carveBullets?: true
}
type Events = Iterator<Match, undefined>

const TASK_MARKER = /[*+-] \[[Xx ]\][ \t\r\n]/y
let verbatimKinds: boolean[] | undefined

/** Capture which code nodes came from a single unmatched backtick while Djot consumes its existing event stream. */
export function withVerbatimKinds<T>(run: () => T): { value: T, kinds: boolean[] } {
  const previous = verbatimKinds
  const kinds: boolean[] = []
  verbatimKinds = kinds
  try { return { value: run(), kinds } } finally { verbatimKinds = previous }
}

/** Top-level block events and note labels in source order, so note placement needs no positions on every node. */
export interface DjotBlockStart { annot: string, start: number, end: number, depth: number }
let blockStarts: DjotBlockStart[] | undefined
const PLUS = 43
const MINUS = 45

export function withDjotBlockStarts<T>(run: () => T): { value: T, starts: DjotBlockStart[] } {
  const previous = blockStarts
  const starts: DjotBlockStart[] = []
  blockStarts = starts
  try { return { value: run(), starts } } finally { blockStarts = previous }
}

function recordBlockStarts(inner: Events, starts: DjotBlockStart[]): Events {
  let depth = 0
  return { next(): IteratorResult<Match> {
    const step = inner.next()
    if (step.done) return step
    const annot = step.value.annot
    const sign = annot.charCodeAt(0)
    if ((depth === 0 && annot !== 'blankline') || annot === 'note_label') {
      starts.push({ annot, start: step.value.startpos, end: step.value.endpos, depth })
    }
    if (sign === PLUS) depth++
    else if (sign === MINUS) depth--
    return step
  } }
}

function recordVerbatimEvents(inner: Events, kinds: boolean[]): Events {
  let opener = -1
  return { next(): IteratorResult<Match> {
    const step = inner.next()
    if (step.done) return step
    const event = step.value
    if (event.annot === '+verbatim') opener = event.startpos === event.endpos ? event.startpos : -1
    else if (event.annot === '-verbatim') kinds.push(opener === event.startpos && opener >= 0)
    return step
  } }
}

/** Installs every patch; the prototypes are taken from a parser the library opens. */
export function installDjotUpstreamFixes(): void {
  const events = parseDjotEvents('x\ny\n')
  const block = Object.getPrototypeOf(events) as { [Symbol.iterator]: (this: Block) => Events, carveUpstream?: true }
  if (block.carveUpstream === true) return
  block.carveUpstream = true
  const iterate = block[Symbol.iterator]
  block[Symbol.iterator] = function (this: Block) {
    separateTaskBullets(this)
    closeDivAfterEndedCodeHost(this)
    definitionsMayEndInSpaces(this)
    const events = detachAttributesAtBlankLines(iterate.call(this), this.subject)
    const recorded = blockStarts === undefined ? events : recordBlockStarts(events, blockStarts)
    return verbatimKinds === undefined ? recorded : recordVerbatimEvents(recorded, verbatimKinds)
  }
  iterate.call(events as unknown as Block).next()
  const containers: unknown = Reflect.get(events, 'containers')
  const inline: unknown = Array.isArray(containers) ? Reflect.get(containers.at(-1) as object, 'inlineParser') : undefined
  if (inline !== null && typeof inline === 'object') patchInline(inline as Inline)
}

/** Hold only the changed descriptors so a warm importer call does no parser discovery or patch construction. */
class PropertySnapshot {
  private readonly original = new Map<PropertyKey, PropertyDescriptor>()
  private readonly changed = new Map<PropertyKey, { before: PropertyDescriptor | undefined,
    after: PropertyDescriptor | undefined }>()
  private readonly target: object

  constructor(target: object) {
    this.target = target
    for (const key of Reflect.ownKeys(target)) this.original.set(key, Object.getOwnPropertyDescriptor(target, key)!)
  }

  capturePatched(): void {
    const keys = new Set([...this.original.keys(), ...Reflect.ownKeys(this.target)])
    for (const key of keys) {
      const before = this.original.get(key)
      const after = Object.getOwnPropertyDescriptor(this.target, key)
      if (!sameDescriptor(before, after)) this.changed.set(key, { before, after })
    }
  }

  apply(): void {
    for (const [key, { after }] of this.changed) this.set(key, after)
  }

  restore(): void {
    for (const [key, { before }] of this.changed) this.set(key, before)
  }

  private set(key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
    if (descriptor === undefined) Reflect.deleteProperty(this.target, key)
    else Object.defineProperty(this.target, key, descriptor)
  }
}

const DESCRIPTOR_FIELDS = ['value', 'get', 'set', 'writable', 'enumerable', 'configurable'] as const

function sameDescriptor(before: PropertyDescriptor | undefined, after: PropertyDescriptor | undefined): boolean {
  return DESCRIPTOR_FIELDS.every(field => before?.[field] === after?.[field])
}

class DjotPatchScope {
  private readonly snapshots: PropertySnapshot[]
  private depth = 0

  constructor() {
    const events = parseDjotEvents('x\ny\n')
    events[Symbol.iterator]().next()
    const containers = Reflect.get(events, 'containers') as object[]
    const inline = Reflect.get(containers.at(-1)!, 'inlineParser') as Inline
    this.snapshots = [new PropertySnapshot(Object.getPrototypeOf(events) as object),
      new PropertySnapshot(Object.getPrototypeOf(inline) as object), new PropertySnapshot(inline.matchers)]
    try {
      patchDjotImageMarker()
      installDjotUpstreamFixes()
      for (const snapshot of this.snapshots) snapshot.capturePatched()
    } finally {
      for (const snapshot of this.snapshots) snapshot.restore()
    }
  }

  run<T>(run: () => T): T {
    if (this.depth === 0) for (const snapshot of this.snapshots) snapshot.apply()
    this.depth++
    try { return run() } finally {
      this.depth--
      if (this.depth === 0) for (const snapshot of this.snapshots) snapshot.restore()
    }
  }
}

let scopedDjotFixes: DjotPatchScope | undefined

/** The pinned Djot fixes may touch shared parser methods and matchers only while this importer parses. */
export function withScopedDjotFixes<T>(run: () => T): T {
  scopedDjotFixes ??= new DjotPatchScope()
  return scopedDjotFixes.run(run)
}

/** Unreleased Djot fix: an image marker must not consume the preceding text run. */
function patchDjotImageMarker(): void {
  const events = parseDjotEvents('x\ny\n')
  events[Symbol.iterator]().next()
  const containers = Reflect.get(events, 'containers') as object[]
  const parser = Reflect.get(containers.at(-1)!, 'inlineParser') as Inline
  const prototype = Object.getPrototypeOf(parser) as Inline & { carveImageMarker?: true }
  if (prototype.carveImageMarker === true || typeof prototype.addMatch !== 'function') return
  const addMatch = prototype.addMatch
  prototype.addMatch = function (this: Inline, startpos, endpos, annot, matchIndex) {
    const previous = matchIndex === undefined ? undefined : this.matches[matchIndex]
    if (annot === 'image_marker' && previous?.annot === 'str' && previous.startpos < startpos) {
      previous.endpos = startpos - 1
      return
    }
    addMatch.call(this, startpos, endpos, annot, matchIndex)
  }
  prototype.carveImageMarker = true
}

/** A code fence shields a div closer only while the quote, list item or footnote around that code still owns the line. */
function codeHostContinues(parser: Block, div: ListContainer): boolean {
  let at = parser.pos
  let indent = parser.indent
  const from = parser.containers.indexOf(div)
  for (const host of parser.containers.slice(from + 1, -1)) {
    if (host.name === 'block_quote') {
      if (parser.subject[at] !== '>' || !/[ \t\r\n]/u.test(parser.subject[at + 1] ?? '')) return false
      at++
      while (parser.subject[at] === ' ' || parser.subject[at] === '\t') at++
      indent = at - parser.startline
    } else if (host.name === 'list' || host.name === 'list_item' || host.name === 'footnote') {
      if (indent <= host.extra.indent && at !== parser.starteol) return false
    }
  }
  return true
}

/** djot.js 0.3.2 checks only the innermost code block, ignoring a quote or list that ends before it. */
function closeDivAfterEndedCodeHost(parser: Block): void {
  const div = parser.specs.find(spec => spec.name === 'fenced_div')
  if (div === undefined) return
  const proceed = div.continue
  div.continue = container => {
    if (parser.tip()?.name !== 'code_block' || codeHostContinues(parser, container)) return proceed(container)
    const tip = parser.tip
    parser.tip = () => undefined
    try { return proceed(container) } finally { parser.tip = tip }
  }
}

const SPACED_DEFINITION = /\[([^\]\r\n]*)\]:[ \t]*([^ \t\r\n]+)[ \t]+(?=[\r\n])/y

/** carve#7495, not upstream: spaces and tabs after a link definition's destination, on any of its lines, are dropped. */
function definitionsMayEndInSpaces(parser: Block): void {
  const definition = parser.specs.find(spec => spec.name === 'reference_definition')
  if (definition === undefined) return
  const open = definition.open
  const proceed = definition.continue
  definition.open = spec => {
    if (open(spec)) return true
    if (!endsInSpace(parser)) return false
    SPACED_DEFINITION.lastIndex = parser.pos
    const match = SPACED_DEFINITION.exec(parser.subject)
    if (match === null) return false
    const found = { startpos: match.index, endpos: parser.starteol, captures: [match[1]!, match[2]!] }
    const find = parser.find
    parser.find = () => found
    try { return beforeTrailingSpaces(parser, () => open(spec)) } finally { parser.find = find }
  }
  definition.continue = container => endsInSpace(parser)
    ? beforeTrailingSpaces(parser, () => proceed(container)) : proceed(container)
}

function endsInSpace(parser: Block): boolean {
  const last = parser.subject[parser.starteol - 1]
  return last === ' ' || last === '\t'
}

/** Runs `run` with the line ending at its last character that is not a space or a tab. */
function beforeTrailingSpaces(parser: Block, run: () => boolean): boolean {
  const { starteol } = parser
  let end = starteol
  while (end > parser.pos && (parser.subject[end - 1] === ' ' || parser.subject[end - 1] === '\t')) end--
  parser.starteol = end
  try { return run() } finally { parser.starteol = starteol }
}

/**
 * jgm/djot.js df32bf3: block attributes apply only to a block right after them; a blank line drops them. Attribute
 * groups wait for the next event that consumes them (a container opener or a thematic break); a blank line first
 * strips their attribute events, so nothing is merged and the event order, which decides tight lists, is kept.
 * carve#7402, not upstream: a container close or the end of the input strips them too, so a group never reaches a
 * block outside its container. Each stripped group is recorded for the loss report.
 */
function detachAttributesAtBlankLines(inner: Events, subject: string): Events {
  const held: Match[] = []
  let inGroup = false
  let lastEnd = -1
  let ready: Match[] = []
  let next = 0
  let finished = false
  const settle = (event: Match): Match[] => {
    const annot = event.annot
    const grouped = inGroup || annot === '+block_attributes'
    const blankLine = annot === 'blankline' && startsLine(subject, lastEnd, event.startpos)
    if (!grouped) lastEnd = event.endpos
    if (held.length === 0 && annot !== '+block_attributes') return [event]
    if (annot === '+block_attributes') inGroup = true
    else if (annot === '-block_attributes') inGroup = false
    else if (!inGroup) {
      const outcome = heldOutcome(annot, blankLine)
      if (outcome !== 'hold') return release(held, event, outcome === 'drop')
    }
    held.push(event)
    return []
  }
  return {
    next(): IteratorResult<Match> {
      for (;;) {
        if (next < ready.length) return { value: ready[next++]!, done: false }
        if (finished) return { value: undefined, done: true }
        const step = inner.next()
        finished = step.done === true
        if (step.done === true) recordDropped(held)
        ready = step.done === true ? held.splice(0) : settle(step.value)
        next = 0
      }
    },
  }
}

/** A container opener or a thematic break takes held groups; a blank line, a close or the end drops them. */
function heldOutcome(annot: string, blankLine: boolean): 'hold' | 'take' | 'drop' {
  if (blankLine) return 'drop'
  if (annot === 'blankline') return 'hold'
  if (decides(annot)) return 'take'
  return annot.startsWith('-') ? 'drop' : 'hold'
}

/** Empties `held` into the events to pass on before `event`. */
function release(held: Match[], event: Match, drop: boolean): Match[] {
  const out = drop ? withoutAttributes(held) : held.slice()
  if (drop) recordDropped(held)
  held.length = 0
  out.push(event)
  return out
}

/** djot.js also reports the line end after a closing fence as `blankline`; only a line no other event touches is blank. */
function startsLine(subject: string, lastEnd: number, at: number): boolean {
  return lastEnd < 0 || subject.lastIndexOf('\n', at - 1) >= lastEnd
}

/** A container opener or a thematic break takes held attributes. */
function decides(annot: string): boolean {
  return annot === 'thematic_break' || annot.startsWith('+')
}

let droppedGroups: Set<number> | undefined

/** The source offsets of the `{` of each attribute group the parses inside `run` dropped. */
export function withDroppedBlockAttributes<T>(run: () => T): { value: T, dropped: number[] } {
  const previous = droppedGroups
  const dropped = new Set<number>()
  droppedGroups = dropped
  try { return { value: run(), dropped: [...dropped].sort((a, b) => a - b) } } finally { droppedGroups = previous }
}

/** Only a class, an id or a key sets an attribute; spaces, comments and empty markers lose nothing. */
function recordDropped(held: readonly Match[]): void {
  if (droppedGroups === undefined) return
  let open = -1
  for (const event of held) {
    if (event.annot === '+block_attributes') open = event.startpos
    else if (event.annot === '-block_attributes') open = -1
    else if (open >= 0 && (event.annot === 'class' || event.annot === 'id' || event.annot === 'key')) {
      droppedGroups.add(open)
      open = -1
    }
  }
}

/** The held events with each attribute group emptied to its boundaries. */
function withoutAttributes(held: readonly Match[]): Match[] {
  const out: Match[] = []
  let inside = false
  for (const event of held) {
    if (event.annot === '+block_attributes') inside = true
    if (!inside || isGroupBoundary(event)) out.push(event)
    if (event.annot === '-block_attributes') inside = false
  }
  return out
}

function isGroupBoundary(event: Match): boolean {
  return event.annot === '+block_attributes' || event.annot === '-block_attributes'
}

/** jgm/djot.js 7892004: a task list's style includes its bullet, so `- [ ]` and `+ [ ]` items are two lists. */
function separateTaskBullets(parser: Block): void {
  if (parser.carveBullets === true) return
  parser.carveBullets = true
  const list = parser.specs.find(spec => spec.name === 'list')
  if (list === undefined) return
  const open = list.open
  const proceed = list.continue
  list.open = spec => {
    const bullet = parser.subject.charAt(parser.pos)
    if (!open(spec)) return false
    const tip = parser.tip()
    if (tip?.extra.styles?.includes('X') === true) tip.extra.carveBullet = bullet
    return true
  }
  list.continue = container => {
    const bullet = container.extra.carveBullet
    if (bullet !== undefined && parser.indent <= container.extra.indent && parser.pos !== parser.starteol) {
      TASK_MARKER.lastIndex = parser.pos
      if (TASK_MARKER.test(parser.subject) && parser.subject.charAt(parser.pos) !== bullet) return false
    }
    return proceed(container)
  }
}

function patchInline(parser: Inline): void {
  const prototype = Object.getPrototypeOf(parser) as Inline
  const matchers = parser.matchers
  nestedNoteLabelIsText(matchers)
  escapedDollarIsText(matchers)
  escapedBackslashKeepsDisplayMath(matchers)
  spanNeedsAttributes(matchers, prototype)
  for (const [c, fallback] of DELIMITERS) {
    const code = c.codePointAt(0)!
    const matcher = matchers[code]
    if (matcher === undefined) continue
    const delimiter: Matcher = QUOTE_DEFAULTS.has(fallback) ? keepQuoteDefault(matcher, fallback) : matcher
    matchers[code] = (self, pos, endpos) => {
      // C_HYPHEN builds its delete matcher only for a brace-adjacent `-`; any other `-` is a dash.
      if (c === '-' && self.subject[pos - 1] !== '{' && self.subject[pos + 1] !== '}') return matcher(self, pos, endpos)
      return closesAcrossLink(self, pos, endpos, c, fallback) ?? delimiter(self, pos, endpos)
    }
  }
}

/** A nested bracket invalidates a Djot note label, leaving its opener available to the link parser. */
function nestedNoteLabelIsText(matchers: Record<number, Matcher>): void {
  const bracket = matchers[0x5b]
  if (bracket === undefined) return
  matchers[0x5b] = (self, pos, endpos) => {
    if (self.subject[pos + 1] === '^' && hasNestedNoteBracket(self.subject, pos + 2, endpos)) {
      self.addOpener('[', pos, pos, 'str')
      return pos + 1
    }
    return bracket(self, pos, endpos)
  }
}

/** Only an unescaped `[` before the first note closer makes the label nested. */
function hasNestedNoteBracket(subject: string, start: number, end: number): boolean {
  let nested = false
  let slashes = 0
  for (let at = start; at <= end; at++) {
    if (subject[at] === '\\') { slashes++; continue }
    if (subject[at] === ']') return nested
    if (subject[at] === '[' && slashes % 2 === 0) nested = true
    slashes = 0
  }
  return false
}

const QUOTE_DEFAULTS = new Set(['left_single_quote', 'right_single_quote', 'left_double_quote', 'right_double_quote'])

/**
 * jgm/djot.js 6208947: 0.3.2 rewrites the quote default it captured once per module on an explicit `{"` or `"}`
 * marker, so the flip outlives the call. The default match this call adds is set from its own markers again.
 */
function keepQuoteDefault(matcher: Matcher, fallback: string): Matcher {
  return (self, pos, endpos) => {
    const expected = closerShape(self, pos, endpos, fallback).defaultMatch
    const before = self.matches.length
    const result = matcher(self, pos, endpos)
    const added = self.matches.at(-1)
    if (self.matches.length === before + 1 && added !== undefined && QUOTE_DEFAULTS.has(added.annot)) added.annot = expected
    return result
  }
}

/** Each `betweenMatched` delimiter of djot.js 0.3.2 with the match it falls back to. */
const DELIMITERS: readonly (readonly [string, string])[] = [
  ['~', 'str'], ['^', 'str'], ['_', 'str'], ['*', 'str'], ['+', 'str'], ['=', 'str'], ['-', 'str'],
  ['\'', 'right_single_quote'], ['"', 'left_double_quote'],
]

/**
 * jgm/djot.js 713a417: inside a link destination a delimiter does not close an opener from before the link's `[`; it
 * stays text. The closer test repeats `betweenMatched`, which decides the same way once this returns null.
 */
function closesAcrossLink(self: Inline, pos: number, endpos: number, c: string, fallback: string): number | null {
  if (!self.destination) return null
  const link = self.openers['[']?.at(-1)
  if (link?.annot !== 'explicit_link') return null
  const closer = closerShape(self, pos, endpos, fallback)
  const opener = self.openers[closer.closeMarker ? `{${c}` : c]?.at(-1)
  if (!closer.canClose || opener === undefined || opener.endpos === pos - 1 || opener.startpos >= link.startpos) return null
  self.addMatch(pos, closer.endcloser, closer.defaultMatch)
  return closer.endcloser + 1
}

function closerShape(self: Inline, pos: number, endpos: number, fallback: string) {
  const openMarker = self.matches.at(-1)?.annot === 'open_marker'
  const closeMarker = !openMarker && pos + 1 <= endpos && self.subject[pos + 1] === '}'
  const canClose = closeMarker || (!openMarker && pos > 0 && !/[ \t\r\n]/u.test(self.subject[pos - 1] ?? ' '))
  let defaultMatch = fallback
  if (openMarker) defaultMatch = defaultMatch.replace(/^right/u, 'left')
  else if (closeMarker) defaultMatch = defaultMatch.replace(/^left/u, 'right')
  return { closeMarker, canClose, endcloser: closeMarker ? pos + 1 : pos, defaultMatch }
}

/** jgm/djot.js 1d4843b: a backslash-escaped `$` before a code span is text, not an inline math prefix. */
function escapedDollarIsText(matchers: Record<number, Matcher>): void {
  const backtick = matchers[0x60]
  if (backtick === undefined) return
  matchers[0x60] = (self, pos, endpos) => {
    const previous = self.matches.at(-2)
    const escaped = self.subject[pos - 1] === '$' && previous?.annot === 'escape' && previous.endpos === pos - 2
    const result = backtick(self, pos, endpos)
    const last = self.matches.at(-1)
    if (escaped && last?.annot === '+inline_math' && last.startpos === pos - 1) {
      self.matches.splice(-1, 1, { startpos: pos - 1, endpos: pos - 1, annot: 'str' }, { ...last, startpos: pos, annot: '+verbatim' })
      self.verbatimType = 'verbatim'
    }
    return result
  }
}

/**
 * carve-js#5590, not upstream: djot.js (0.3.2 and main) refuses `$$` display math whenever the byte before it is a
 * backslash, so an escaped one (`\\$$`) refused it too. Only an `escape` match right before the `$$` refuses it.
 */
function escapedBackslashKeepsDisplayMath(matchers: Record<number, Matcher>): void {
  const backtick = matchers[0x60]
  if (backtick === undefined) return
  matchers[0x60] = (self, pos, endpos) => {
    const before = self.matches.at(-3)
    const refused = self.subject.startsWith('$$', pos - 2) && self.subject[pos - 3] === '\\'
      && !(before?.annot === 'escape' && before.endpos === pos - 3)
    const result = backtick(self, pos, endpos)
    const dollar = self.matches.at(-2)
    const last = self.matches.at(-1)
    if (refused && last?.annot === '+inline_math' && last.startpos === pos - 1
      && dollar?.annot === 'str' && dollar.startpos === pos - 2 && dollar.endpos === pos - 2) {
      self.matches.splice(-2, 2, { ...last, startpos: pos - 2, annot: '+display_math' })
      self.verbatimType = 'display_math'
    }
    return result
  }
}

/** jgm/djot.js 00eb258: `[text]{` is a span only when a valid attribute block follows; otherwise both brackets are text. */
function spanNeedsAttributes(matchers: Record<number, Matcher>, prototype: Inline): void {
  const bracket = matchers[0x5d]
  if (bracket === undefined) return
  matchers[0x5d] = (self, pos, endpos) => {
    const opener = self.openers['[']?.at(-1)
    const result = bracket(self, pos, endpos)
    const last = self.matches.at(-1)
    if (self.allowAttributes && opener?.matchIndex !== undefined && last?.annot === '-span' && last.startpos === pos) {
      self.carvePendingSpan = { open: opener.matchIndex, close: self.matches.length - 1, brace: pos + 1 }
    }
    return result
  }
  const reparse = prototype.reparseAttributes
  prototype.reparseAttributes = function (this: Inline) {
    const pending = this.carvePendingSpan
    if (this.attributeSlices !== null && pending !== undefined && pending.brace === this.attributeStart) {
      this.matches[pending.open]!.annot = 'str'
      this.matches[pending.close]!.annot = 'str'
      this.carvePendingSpan = undefined
    }
    reparse.call(this)
  }
}
