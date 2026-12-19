// The model supplies ownership, including punctuation outside text (link targets, code, etc.).
// Decide all escapes against that fixed input. A closing unit can settle a pending opener,
// but no decision depends on re-emitting a prefix or looking at a parsed candidate.
import { type Node, forEachSlot } from '../../src/ast.ts'
import { charsText } from '../../src/arrays.ts'
import { emptyMemo, readAttributeBlock } from '../../src/attributes.ts'
import { isDefinition, isListMarker, orderedDelimiter } from '../../src/lines.ts'
import { ARROW_MAX_BARS, DEPTH_CAP } from '../../src/inline-tables.ts'
import { snippetUseEnd } from '../../src/snippets.ts'
import { isAsciiPunctuation } from '../../src/unicode.ts'
import { IN_CELL } from '../../src/write-inline.ts'
import { addAsked, setForm } from '../../src/write-layout-sidecar.ts'
import type { Asked } from '../../src/write-pairs.ts'
import { LONGEST_BLOCK } from '../../src/write-plan.ts'
import { caretLine, lineBlockFence, lineBlockFenceEscape, opensBlock, orderedMarker, runLength } from '../../src/write-plan-block-rules.ts'
import { type LeafPlace, lineEscape, UNDECIDED } from '../../src/write-plan-lines.ts'
import { ATOM, CLOSE, createLeaf, ESCAPE, type Leaf, leafText, modelInlines, OPEN, TEXT } from '../../src/write-plan-model.ts'
import { behindHost, code, isLiteral, lastClose, LF, RESOLVERS } from '../../src/write-plan-resolvers.ts'
import type { Writer } from '../../src/write-state.ts'
import {
  ATTR_EQUALS_CODE, BRACE_CLOSE, BRACE_OPEN, BRACED_CLOSER_MARKS, BRACKET_CLOSE_CODE, BRACKET_OPEN_CODE,
  BRACKETED, canCloseBare, canOpenBare, CAPTION_CODE, COLON_CODE, GREATER_CODE, HYPHEN_CODE, INLINE_TRIGGERS, LESS_CODE,
  isBareCode, isBracketTail, isNameEndPunctuation, LABEL_CODE, LINE_TRIGGERS, NOTE_CODE, PLUS_CODE, UNDERLINE_CODE, XREF_HASH, XREF_SLASH,
} from '../../src/write-tables.ts'

/** Text delimiters and brackets cannot consume the closing mark of their enclosing node. */
class Scope {
  readonly brackets: number[]
  readonly insideBrackets: boolean
  readonly marks = new Map<number, number>()
  readonly mark: number

  constructor(owner?: Node, mark = -1, outer?: Scope) {
    const bracketed = owner !== undefined && BRACKETED.has(owner.type)
    this.insideBrackets = bracketed || outer?.insideBrackets === true
    this.brackets = bracketed ? [] : outer?.brackets ?? []
    this.mark = mark
  }
}

class Decisions {
  private readonly leaf: Leaf
  private readonly w: Writer
  private readonly escaped: Uint8Array
  private readonly label: boolean
  private source?: string
  private literalEnd = 0
  private readonly scopes = [new Scope()]

  constructor(w: Writer, leaf: Leaf, label: boolean) {
    this.label = label
    this.w = w
    this.leaf = leaf
    this.escaped = new Uint8Array(leaf.codes.length)
  }

  private scope(): Scope {
    return this.scopes[this.scopes.length - 1]!
  }

  private stanza(at: number): void {
    if (at !== 0) return
    const leaf = this.leaf
    const fence = lineBlockFenceEscape(leaf)
    if (fence >= 0) this.escaped[fence] = 1
    if (lineBlockFence(leaf, 0) || caretLine(leaf)) this.escaped[0] = 1
  }

  private line(at: number, place: LeafPlace): void {
    const leaf = this.leaf
    if (place.line) return this.stanza(at)
    if (!place.paragraph && !(place.term && at > 0)) return
    // A literal caption marker is safe to quote without searching the paragraph above it.
    if (leaf.codes[at] === CAPTION_CODE) {
      this.captionMarker(at)
      return
    }
    const target = lineEscape(leaf, at, at === 0, place)
    if (target >= 0) this.escaped[target] = 1
    else if (target === UNDECIDED) this.ambiguousLine(at)
    else if (place.item && leaf.codes[at] === PLUS_CODE && (at + 1 === leaf.codes.length || leaf.codes[at + 1] === LF)) {
      this.escaped[at] = 1
    }
  }

  private captionMarker(at: number): void {
    const leaf = this.leaf
    if (leaf.kinds[at] !== TEXT) return
    const next = leaf.codes[at + 1]
    if (next === 32 || next === 9) this.escaped[at] = 1
  }

  private ambiguousLine(at: number): void {
    const leaf = this.leaf
    const stop = leaf.codes.indexOf(LF, at)
    const line = charsText(leaf.codes, at, stop < 0 ? leaf.codes.length : stop)
    if (isDefinition(line, 0, line.length)) {
      this.definition(at)
    } else if (orderedMarker(leaf, at) && isListMarker(line, 0, line.length)) {
      const delimiter = orderedDelimiter(line, 0, line.length)
      if (delimiter >= 0) this.escaped[at + delimiter] = 1
    } else if (leaf.codes[at] !== BRACKET_OPEN_CODE && LINE_TRIGGERS[code(leaf, at)] && opensBlock(leaf, at)) {
      this.escaped[at] = 1
    }
  }

  // A reference is part of the tree. Protect the text colon, not its opening bracket.
  private definition(at: number): void {
    const leaf = this.leaf
    const owner = leaf.owners[at]
    if (owner?.type === 'strong') return setForm(this.w, owner)
    if (owner?.type === 'footnote_ref' || owner?.type === 'link') {
      let end = at + 1
      if (leaf.kinds[at] === OPEN) {
        while (end < leaf.codes.length && !(leaf.owners[end] === owner && leaf.kinds[end] === CLOSE)) end++
      }
      while (leaf.owners[end] === owner) end++
      if (leaf.codes[end] === COLON_CODE) this.escaped[end] = 1
    } else this.escaped[at] = 1
  }

  private enter(at: number): void {
    const leaf = this.leaf
    if (leaf.kinds[at - 1] === OPEN && leaf.owners[at] === leaf.owners[at - 1]) return
    const first = code(leaf, at)
    const mark = first === BRACE_OPEN ? code(leaf, at + 1) : first
    const owner = leaf.owners[at]!
    if (isBareCode(first) && !canOpenBare(code(leaf, at - 1), code(leaf, at + 1))) setForm(this.w, owner)
    this.scopes.push(new Scope(owner, mark, this.scope()))
  }

  private leave(at: number): void {
    const leaf = this.leaf
    if (leaf.kinds[at - 1] === CLOSE && leaf.owners[at] === leaf.owners[at - 1]) return
    const scope = this.scopes.pop()!
    if (code(leaf, at) === BRACKET_CLOSE_CODE) {
      for (const open of scope.brackets) this.escaped[open] = 1
    } else if (isBareCode(code(leaf, at)) && code(leaf, at + 1) !== BRACE_CLOSE &&
      !canCloseBare(code(leaf, at - 1), code(leaf, at + 1))) setForm(this.w, leaf.owners[at]!)
  }

  private bracket(at: number): void {
    // Leaf labels count even brackets inside code. Protect their text without trying a candidate.
    if (this.label) {
      this.escaped[at] = 1
      return
    }
    const leaf = this.leaf
    const scope = this.scope()
    if (leaf.codes[at] === BRACKET_OPEN_CODE) {
      if (scope.brackets.length + this.scopes.length >= DEPTH_CAP) this.escaped[at] = 1
      else scope.brackets.push(at)
      return
    }
    const open = scope.brackets.pop()
    if (open === undefined) {
      if (scope.insideBrackets) this.escaped[at] = 1
      return
    }
    this.closedPair(open, at, scope)
  }

  private closedPair(open: number, at: number, scope: Scope): void {
    const leaf = this.leaf
    const colon = leaf.extensions.get(open)
    if (colon !== undefined) this.escaped[colon] = 1
    const note = code(leaf, open - 1) === NOTE_CODE && leaf.kinds[open - 1] === TEXT
    const label = code(leaf, open + 1) === LABEL_CODE && at > open + 2
    if (note || label || isBracketTail(code(leaf, at + 1)) || this.w.linkKeys.size > 0) {
      this.escaped[open] = 1
      if (scope.insideBrackets || scope.brackets.length > 0) this.escaped[at] = 1
    }
  }

  private delimiter(at: number, mark: number): void {
    const leaf = this.leaf
    const before = code(leaf, at - 1)
    const after = code(leaf, at + 1)
    const scope = this.scope()
    if (mark === scope.mark && (after === BRACE_CLOSE || isBareCode(mark))) {
      this.escaped[at] = 1
      return
    }
    if (!isBareCode(mark) || before === mark || after === mark) return
    if (canCloseBare(before, after)) this.closeDelimiter(mark)
    if (canOpenBare(before, after)) scope.marks.set(mark, at)
  }

  private closeDelimiter(mark: number): void {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const marks = this.scopes[i]!.marks
      const open = marks.get(mark)
      if (open !== undefined) {
        this.escaped[open] = 1
        marks.delete(mark)
        return
      }
    }
  }

  // An attribute block with no host is literal as a whole. If it would absorb a node,
  // keep that node visible by quoting the opening brace instead.
  private attribute(at: number): boolean {
    const leaf = this.leaf
    const source = this.source ??= leafText(leaf)
    // A snippet name can be longer than a JS argument list. Scan the shared string in place.
    if (leaf.codes[at + 1] === BRACE_OPEN) {
      if (snippetUseEnd(source, at, source.length) >= 0) this.escaped[at] = 1
      return true
    }
    // Overlapping unquoted attribute values can all end at the same distant brace.
    // Use the planner's existing lookahead bound for each candidate.
    const limit = Math.min(source.length, at + LONGEST_BLOCK)
    const end = readAttributeBlock(source, at, limit, emptyMemo(), null)
    if (end < 0) {
      // Do not hand a host-adjacent brace back to the unbounded closing-brace scan.
      if (!behindHost(leaf, at)) return false
      this.escaped[at] = 1
      return true
    }
    for (let i = at + 1; i < end; i++) {
      if (leaf.kinds[i] !== TEXT) {
        this.escaped[at] = 1
        return true
      }
    }
    if (behindHost(leaf, at)) this.escaped[at] = 1
    else this.literalEnd = end
    return true
  }

  private longArrow(at: number, value: number): boolean {
    const leaf = this.leaf
    if (code(leaf, at - 1) === value) return false
    const length = runLength(leaf, at, value)
    if (length <= ARROW_MAX_BARS) return false
    if (code(leaf, at - 1) !== LESS_CODE && code(leaf, at + length) !== GREATER_CODE) return false
    for (let i = at; i < at + length; i++) if (leaf.kinds[i] !== TEXT) return false
    this.literalEnd = at + length
    return true
  }

  private boundary(at: number, value: number): boolean {
    const leaf = this.leaf
    const prior = leaf.owners[at - 1]
    if (leaf.kinds[at - 1] === ATOM) {
      if ((prior?.type === 'tag' || prior?.type === 'mention') && isNameEndPunctuation(value)) return true
      if (value === HYPHEN_CODE && code(leaf, at - 1) === HYPHEN_CODE) return true
    }
    if (value === ATTR_EQUALS_CODE && this.scope().mark === UNDERLINE_CODE && leaf.kinds[at - 1] === OPEN) return true
    if (value !== BRACE_OPEN) return false
    const next = code(leaf, at + 1)
    if (!BRACED_CLOSER_MARKS.includes(String.fromCharCode(next))) return false
    return leaf.kinds[at + 1] !== TEXT || lastClose(leaf, next) > at + 2
  }

  private literal(at: number, value: number): boolean {
    if (at < this.literalEnd || INLINE_TRIGGERS[value] !== 1 || isLiteral(this.leaf, at, this.escaped)) return true
    if (value === BRACE_OPEN) return this.attribute(at)
    // An overlapping cross-reference can share its terminator with every later opener.
    // Protect the text opener locally, including the slash that could then pair as emphasis.
    if (value === LESS_CODE && code(this.leaf, at + 1) === XREF_SLASH && code(this.leaf, at + 2) === XREF_HASH) {
      this.escaped[at] = 1
      if (this.leaf.kinds[at + 1] === TEXT) this.escaped[at + 1] = 1
      return true
    }
    return (value === HYPHEN_CODE || value === ATTR_EQUALS_CODE) && this.longArrow(at, value)
  }

  private text(at: number, caption: boolean): void {
    const leaf = this.leaf
    const value = leaf.codes[at]!
    if (this.literal(at, value)) return
    if ((caption && value === XREF_HASH) || this.boundary(at, value)) {
      this.escaped[at] = 1
      return
    }
    if (value === BRACKET_OPEN_CODE || value === BRACKET_CLOSE_CODE) return this.bracket(at)
    if (BRACED_CLOSER_MARKS.includes(String.fromCharCode(value))) this.delimiter(at, value)
    if (isBareCode(value) || this.escaped[at]) return
    RESOLVERS[String.fromCharCode(value)]?.(leaf, at, this.escaped)
    // An ambiguous local predicate normally gives control to the repair rounds.
    // Prefer a literal here, and continue deciding the rest of the same leaf.
    if (leaf.undecided !== null) {
      this.escaped[at] = 1
      leaf.undecided = null
    }
  }

  private startsLine(at: number, caption: boolean): boolean {
    if (at === 0) return !caption
    const leaf = this.leaf
    // An atom owns its internal lines. Its own speller protects them.
    return leaf.codes[at - 1] === LF && !(leaf.kinds[at] === ATOM && leaf.owners[at] === leaf.owners[at - 1])
  }

  run(place: LeafPlace | undefined, caption: boolean): void {
    const leaf = this.leaf
    for (let at = 0; at < leaf.codes.length; at++) {
      if (place && !leaf.inTitle && this.startsLine(at, caption)) this.line(at, place)
      switch (leaf.kinds[at]!) {
        case OPEN: this.enter(at); break
        case CLOSE: this.leave(at); break
        case TEXT: this.text(at, caption); break
      }
    }
    this.record()
  }

  private record(): void {
    const added: Asked = new Map()
    for (let at = this.escaped.indexOf(1); at >= 0; at = this.escaped.indexOf(1, at + 1)) {
      const node = this.leaf.owners[at]
      if (node?.type !== 'text' || this.leaf.kinds[at - 1] === ESCAPE) continue
      const offsets = added.get(node) ?? []
      offsets.push(this.leaf.offsets[at]!)
      added.set(node, offsets)
    }
    addAsked(this.w, added)
  }
}

// A split row, adjacent code run or opaque extension may leave a partial model.
// Protect its text directly, without consulting the partial prefix or the reader.
function protectText(w: Writer, nodes: readonly Node[]): void {
  for (const node of nodes) {
    if (node.type !== 'text') {
      forEachSlot(node, children => protectText(w, children))
      continue
    }
    const offsets: number[] = []
    for (let at = 0; at < node.value.length; at++) {
      if (isAsciiPunctuation(node.value.charCodeAt(at))) offsets.push(at)
    }
    if (offsets.length > 0) w.escapes.set(node, offsets)
  }
}

export function decideLeaf(w: Writer, nodes: readonly Node[], flags: number, place: LeafPlace | undefined,
  context: { title: boolean, caption: boolean, label: boolean }): void {
  const leaf = createLeaf()
  leaf.inCell = (flags & IN_CELL) !== 0
  leaf.inTitle = context.title
  leaf.inLine = place?.line === true
  modelInlines(w, leaf, nodes, flags)
  if (leaf.undecided !== null) return protectText(w, nodes)
  new Decisions(w, leaf, context.label).run(place, context.caption)
}
