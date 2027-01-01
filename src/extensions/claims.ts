import { append } from '../append.ts'
import { pushAll, pushReversed } from '../arrays.ts'
import { type Attrs, type Block, type BlockExtensionNode, cloneExpanded, cloneTree, type CodeBlockNode, type DivNode, type DocumentNode,
  forEachSlot, type LeafExtensionNode, type InlineExtensionNode, type Node, type SpanNode } from '../ast.ts'
import { treesEqual } from '../ast-json.ts'
import { plainText } from '../ast-text.ts'
import type { ParsedTree } from '../ast-blocks.ts'
import { CarveTreeError, fragmentValidator } from '../ast-validate.ts'
import { addFinding, type Findings } from '../diagnostics.ts'
import { readOpenerInfo } from '../opener.ts'
import { NO_SCOPE, type SourceScope } from '../source-scope.ts'
import type { AuthoredSource } from '../write-state.ts'
import { extensionSpan } from './core-fallback.ts'
import { declarationOf } from './declaration.ts'
import { ClaimLines } from './claim-lines.ts'
import { type ClaimLink, EndlessClaim, isClaimedAround, linkClaim, refuseBuilt, repeatsClaim, sameClaim } from './claim-chain.ts'
import type { ExtensionClaim, ExtensionDefinition, ExtensionSource } from './types.ts'

/** What the document whose claims are being read defines for a content: its terms and its link keys. */
let scope: SourceScope = NO_SCOPE
let authoredSource: AuthoredSource | null = null
let spelling: ClaimSpeller | null = null
let claimLines = new ClaimLines()
/** The names of the div matchers of the pass and the names on the openers of its divs; null outside a pass. */
let divClaims: { names: ReadonlySet<string>, sourceNames: ReadonlyMap<Node, string> | null } | null = null
/** Whether the claim speller is writing a record, so a write inside a transform reads no claims of the pass. */
let spellingClaim = false

/** The source of a claimed node. */
export interface Spelled {
  source: string
  /**
   * The blocks of `source`, or null where a repair or lint round changed or gave up an escape for the group around it:
   * a block written alone can then differ.
   */
  readBack: (() => readonly Node[]) | null
}

/** Writer boundary used only while extension claims are being read. */
export type ClaimSpeller = (node: DocumentNode['children'][number], scope: SourceScope,
  authored: AuthoredSource | null) => Spelled

/** C2-X-026, C2-W-089: a claimed node is written in its context, so what its document defines for it keeps its form. */
function writeClaimed(node: DocumentNode['children'][number]): Spelled {
  if (spelling === null) throw new Error('Extension claim spelling service is unavailable')
  const previous = spellingClaim
  spellingClaim = true
  try {
    return spelling(node, scope, authoredSource)
  } finally {
    spellingClaim = previous
  }
}

/**
 * C2-W-039 in a record: a div whose first class a matcher of the pass would claim keeps that class on its attribute
 * line unless the name stands on its own opener, so the record does not claim a div that the source does not.
 */
export function isUnclaimedDivName(node: DivNode, name: string): boolean {
  return spellingClaim && divClaims !== null && divClaims.names.has(name) && divClaims.sourceNames?.get(node) !== name
}

/** C2-X-024, C2-X-026: the title and the body of a claimed div are recorded as the writer spells them. */
export function divSource(node: DivNode, name: string): ExtensionSource {
  const lines = claimLines.of(node, writeClaimed)
  const at = lines.findIndex((line) => line.startsWith(':::'))
  const opener = lines[at] ?? ''
  const run = /^:+/.exec(opener)?.[0] ?? ':::'
  const body = lines.slice(at + 1, lines.lastIndexOf(run)).join('\n')
  const source: ExtensionSource = { form: 'div', name, body: body === '' ? '' : `${body}\n` }
  if (node.title !== undefined) {
    const { titleStart, titleEnd } = readOpenerInfo(opener, run.length)
    source.title = opener.slice(titleStart, titleEnd)
  }
  if (node.groupLabel !== undefined) source.groupLabel = node.groupLabel
  return source
}

function claim(node: Node, definition: ExtensionDefinition, sourceNames: ReadonlyMap<Node, string> | null): ExtensionClaim | null {
  const matcher = definition.matcher
  if (matcher === undefined) return null
  switch (matcher.form) {
    case 'div': return node.type === 'div' && sourceNames?.get(node) === matcher.name
      ? divClaim(node, matcher.name, sourceNames) : null
    case 'fence': return node.type === 'code_block' && sourceNames?.get(node) === matcher.name
      ? fenceClaim(node, matcher.name) : null
    case 'inline':
    case 'leaf': return claimBracketed(node, matcher.form, matcher.name)
  }
}

function claimBracketed(node: Node, form: 'inline' | 'leaf', name: string): ExtensionClaim | null {
  if (form === 'inline') return node.type === 'inline_extension' && node.name === name ? inlineClaim(node, name) : null
  return node.type === 'leaf_extension' && node.name === name ? leafClaim(node, name) : null
}

/** The source name of a block of a div claim's body (C2-B-226), for the standard tabs matcher. */
const SOURCE_NAMES = new WeakMap<ExtensionClaim, ReadonlyMap<Node, string>>()

export function claimedSourceName(claim: ExtensionClaim, node: Block): string | undefined {
  return SOURCE_NAMES.get(claim)?.get(node)
}

/** The extension node that replaced each claimed node. */
const CLAIMED_BY = new WeakMap<Node, Node>()

export function claimedBy(node: Node): Node | undefined {
  return CLAIMED_BY.get(node)
}

export function noteClaimed(node: Node, extension: Node): void {
  CLAIMED_BY.set(node, extension)
}

/**
 * C2-W-138: a node that a transform built itself with the position of a block it was given stands for that block. The
 * link is made here, since an expanded include later moves the positions of the blocks still in the tree.
 */
function noteBuilt(transformed: Node, input: ExtensionClaim, pass: Pass): void {
  if (input.form !== 'div') return
  const built = new Map<string, Node>()
  const collect = (nodes: readonly Node[], step: string): void => {
    if (step === 'fallback') return
    for (const node of nodes) {
      const { pos } = node
      if (node.type === 'block_extension' && node.source !== undefined && pos !== undefined) {
        const extent = `${pos.startOffset}:${pos.endOffset}`
        if (!built.has(extent)) built.set(extent, node)
      }
      forEachSlot(node, collect)
    }
  }
  forEachSlot(transformed, collect)
  if (built.size === 0) return
  const link = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      const { pos } = node
      if (pos !== undefined && (node.type === 'div' || node.type === 'code_block') && claimedBy(node) === undefined) {
        const replacement = built.get(`${pos.startOffset}:${pos.endOffset}`)
        if (replacement !== undefined) {
          noteClaimed(node, replacement)
          pass.undo.push(() => { CLAIMED_BY.delete(node) })
        }
      }
      forEachSlot(node, link)
    }
  }
  link(input.body)
}

function divClaim(node: DivNode, name: string, sourceNames: ReadonlyMap<Node, string>): ExtensionClaim {
  const claim: ExtensionClaim = { form: 'div', name, node, body: node.children,
    ...(node.attrs === undefined ? {} : { attrs: node.attrs }),
    ...(node.title === undefined ? {} : { title: plainText(node.title) }),
    ...(node.groupLabel === undefined ? {} : { label: node.groupLabel }), source: divSource(node, name) }
  SOURCE_NAMES.set(claim, sourceNames)
  return claim
}

function fenceClaim(node: CodeBlockNode, name: string): ExtensionClaim {
  const source: ExtensionSource = { form: 'fence', name, body: node.value }
  if (node.title !== undefined) source.title = plainText(node.title)
  if (node.groupLabel !== undefined) source.groupLabel = node.groupLabel
  return { form: 'fence', name, node, value: node.value, ...(node.attrs === undefined ? {} : { attrs: node.attrs }), source,
    ...(source.title === undefined ? {} : { title: source.title }),
    ...(source.groupLabel === undefined ? {} : { label: source.groupLabel }) }
}

function inlineClaim(node: InlineExtensionNode, name: string): ExtensionClaim {
  const core: InlineExtensionNode = { type: 'inline_extension', name, children: node.children }
  const { source: written } = writeClaimed({ type: 'paragraph', children: [core] })
  const source: ExtensionSource = { form: 'inline', name, body: written.slice(name.length + 2, -2) }
  return { form: 'inline', name, node, children: node.children,
    ...(node.attrs === undefined ? {} : { attrs: node.attrs }), source }
}

function leafClaim(node: LeafExtensionNode, name: string): ExtensionClaim {
  const core: LeafExtensionNode = { type: 'leaf_extension', name, children: node.children }
  const { source: written } = writeClaimed(core)
  const source: ExtensionSource = { form: 'leaf', name, body: written.slice(name.length + 3, -2) }
  return { form: 'leaf', name, node, children: node.children,
    ...(node.attrs === undefined ? {} : { attrs: node.attrs }), source }
}

interface ParentSlot { name: string, slot: string }

/** One claim pass: the registry, the definitions that can claim each source name, and what every check of a transform shares. */
interface Pass {
  definitions: readonly ExtensionDefinition[]
  /** The definitions with a transform, by `form:name` of their matcher, in registration order. */
  claimants: ReadonlyMap<string, readonly ExtensionDefinition[]>
  /** The check of a transformed node, in a document that declares every registered extension. */
  validate: (children: DocumentNode['children'], registry: readonly ExtensionDefinition[]) => void
  /** The registry a transform in a parent slot is checked against: its own definition without the parent. */
  slotRegistries: Map<ExtensionDefinition, readonly ExtensionDefinition[]>
  sourceNames: ReadonlyMap<Node, string> | null
  findings: Findings
  /** The captioned fence behind each extension node: the parse knows the line of its markup (C2-H-062). */
  captioned: Map<Node, Node>
  /** The claims whose results hold the node being read, the innermost first. */
  chain: ClaimLink | null
  /** The core node behind each extension node of the pass. */
  claimed: Map<object, Node>
  /** What takes back the changes of the outermost claim being read, in order. */
  undo: (() => void)[]
  /** The claims in the outermost one whose results could not be claimed, by body: their copies have the same result. */
  failed: Map<string, FailedClaim[]>
}

interface FailedClaim { definition: ExtensionDefinition, input: ExtensionClaim, error: Error }

function createPass(definitions: readonly ExtensionDefinition[], sourceNames: ReadonlyMap<Node, string> | null,
  findings: Findings): Pass {
  const claimants = claimantsByKey(definitions)
  const declarations = definitions.map((entry) => ({ name: entry.name, version: entry.version,
    required: false, slots: Object.keys(entry.slots) }))
  const validate = fragmentValidator(declarations)
  return { definitions, claimants, validate, slotRegistries: new Map(), sourceNames, findings,
    captioned: new Map(), chain: null, claimed: new Map(), undo: [], failed: new Map() }
}

/** The definitions with a transform, by `form:name` of their matcher, in registration order. */
function claimantsByKey(definitions: readonly ExtensionDefinition[]): Map<string, ExtensionDefinition[]> {
  const claimants = new Map<string, ExtensionDefinition[]>()
  for (const definition of definitions) {
    if (definition.transform === undefined || definition.matcher === undefined) continue
    const key = `${definition.matcher.form}:${definition.matcher.name}`
    claimants.set(key, [...claimants.get(key) ?? [], definition])
  }
  return claimants
}

const NO_CLAIMANTS: readonly ExtensionDefinition[] = []

/** The definitions that can claim `node`: only a div, a fence or an inline extension with a matcher name is claimed. */
function claimantsOf(node: Node, claimants: ReadonlyMap<string, readonly ExtensionDefinition[]>,
  sourceNames: ReadonlyMap<Node, string> | null): readonly ExtensionDefinition[] {
  if (claimants.size === 0) return NO_CLAIMANTS
  let key: string | undefined
  if (node.type === 'inline_extension') key = `inline:${node.name}`
  else if (node.type === 'leaf_extension') key = `leaf:${node.name}`
  else if (node.type === 'div' || node.type === 'code_block') {
    const name = sourceNames?.get(node)
    if (name !== undefined) key = `${node.type === 'div' ? 'div' : 'fence'}:${name}`
  }
  return key === undefined ? NO_CLAIMANTS : claimants.get(key) ?? NO_CLAIMANTS
}

/** Whether a node of a parsed tree is one that `definitions` can claim, so the claim pass may spell it. */
export function holdsClaimable(document: DocumentNode, definitions: readonly ExtensionDefinition[],
  sourceNames: ReadonlyMap<Node, string> | null): boolean {
  const claimants = claimantsByKey(definitions)
  if (claimants.size === 0) return false
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (claimantsOf(node, claimants, sourceNames).length > 0) return true
    forEachSlot(node, (children) => {
      for (const child of children) pending.push(child)
    })
  }
  return false
}

function registryFor(definition: ExtensionDefinition, pass: Pass, parent: ParentSlot | undefined): readonly ExtensionDefinition[] {
  if (parent === undefined) return pass.definitions
  let registry = pass.slotRegistries.get(definition)
  if (registry === undefined) {
    registry = pass.definitions.map((entry) => {
      if (entry !== definition) return entry
      const copy = { ...entry }
      delete copy.parent
      return copy
    })
    pass.slotRegistries.set(definition, registry)
  }
  return registry
}

/** C2-X-015: a definition with a parent claims only an item of that extension slot. */
function isPlaced({ parent: own }: ExtensionDefinition, parent: ParentSlot | undefined): boolean {
  return own === undefined || (own.name === parent?.name && own.slot === parent.slot)
}

function validTransform(node: BlockExtensionNode | InlineExtensionNode, input: ExtensionClaim,
  definition: ExtensionDefinition, pass: Pass, parent: ParentSlot | undefined): boolean {
  if (node === undefined || typeof node !== 'object' ||
    node.type !== (input.form === 'inline' ? 'inline_extension' : 'block_extension') ||
    node.name !== definition.name || node.version !== definition.version) return false
  if (!isPlaced(definition, parent)) return false
  attachClaim(node, input, input.node)
  coreFallbacks(node)
  const registry = registryFor(definition, pass, parent)
  const children: DocumentNode['children'] = node.type === 'inline_extension' ?
    [{ type: 'paragraph', children: [node] }] : [node]
  try {
    pass.validate(children, registry)
    return true
  } catch (error) {
    if (error instanceof CarveTreeError || error instanceof RangeError) return false
    throw error
  }
}

/** Whether `nodes` or a node below them passes `test`. Expanded content is deeper than the call stack (C2-N-093). */
function holds(nodes: readonly Node[], test: (node: Node) => boolean): boolean {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (test(node)) return true
    forEachSlot(node, (children) => { pushAll(pending, children) })
  }
  return false
}

function isCoreExtension(node: Node): node is InlineExtensionNode {
  return node.type === 'inline_extension' && !node.name.includes('.')
}

/** C2-A-124: every unqualified inline extension below `nodes` stands as its span. */
function lowerCoreExtensions(nodes: readonly Node[]): void {
  const pending = [nodes]
  for (let list = pending.pop(); list !== undefined; list = pending.pop()) {
    for (const [at, node] of list.entries()) {
      if (isCoreExtension(node)) {
        Reflect.set(list, at, extensionSpan(node))
        pending.push(node.children)
      } else forEachSlot(node, (children) => { pending.push(children) })
    }
  }
}

/**
 * C2-X-022: a fallback holds no extension node, so a claimed body copied into one gives each of its core inline
 * extensions as core content. The nodes a transform creates in its slots, as the tabs of a group, are checked too.
 */
function coreFallbacks(node: BlockExtensionNode | InlineExtensionNode): void {
  if (node.fallback !== undefined && holds(node.fallback, isCoreExtension)) {
    const fallback = cloneTree(node.fallback)
    lowerCoreExtensions(fallback)
    Reflect.set(node, 'fallback', fallback)
  }
  for (const nodes of Object.values(node.slots ?? {})) {
    for (const child of nodes) {
      if ((child.type === 'block_extension' || child.type === 'inline_extension') && child.name.includes('.')) {
        coreFallbacks(child)
      }
    }
  }
}

// C2-X-022: claiming children modifies their containing lists. A transform
// can share those lists with its core fallback, even through a nested div.
// Copy only the paths that can receive a replacement, preserving the leaves.
function protectFallback(node: BlockExtensionNode, pass: Pass): void {
  const paths = new Set<Node>()
  function mayReplace(children: readonly Node[]): boolean {
    let found = false
    for (const child of children) {
      if (claimantsOf(child, pass.claimants, pass.sourceNames).length) found = true
      forEachSlot(child, parts => {
        if (mayReplace(parts)) {
          paths.add(child)
          found = true
        }
      })
    }
    return found
  }
  if (mayReplace(node.fallback)) node.fallback = cloneExpanded(node.fallback, paths)
}

interface Transformed { input: ExtensionClaim, node: BlockExtensionNode | InlineExtensionNode }

/** What `definition` makes of `node`: undefined where it does not claim it, null where the node stays core. */
function transformedBy(definition: ExtensionDefinition, node: Node, pass: Pass,
  parent: ParentSlot | undefined): Transformed | null | undefined {
  let failure: Error | undefined
  try {
    const input = claim(node, definition, pass.sourceNames)
    if (input === null) return undefined
    if (repeatsClaim(input, pass.chain, pass.claimed)) return null
    if (isPlaced(definition, parent)) failure = pass.failed.get(input.source.body)
      ?.find((entry) => entry.definition === definition && sameClaim(entry.input, input, pass.claimed))?.error
    if (failure === undefined) {
      const transformed = definition.transform!(input)
      return transformed === null ? undefined : { input, node: transformed }
    }
  } catch (error) {
    noteFailed(node, definition, error, pass.findings)
    return null
  }
  refuseBuilt(node, pass.chain, pass.claimed)
  noteFailed(node, definition, failure, pass.findings)
  return null
}

function replace(node: Node, pass: Pass, parent?: ParentSlot): Node {
  // A transform can use a node or a list twice, so the pass can meet a node that it made.
  if (pass.claimed.has(node)) return node
  // A claimed node that its transform keeps stays core, as a copy of it does.
  const claimants = isClaimedAround(node, pass.chain) ? NO_CLAIMANTS : claimantsOf(node, pass.claimants, pass.sourceNames)
  for (const definition of claimants) {
    const made = transformedBy(definition, node, pass, parent)
    if (made === undefined) continue
    if (made === null) break
    const { input, node: transformed } = made
    if (!validTransform(transformed, input, definition, pass, parent)) {
      addFinding(pass.findings, node, { code: 'extension-fallback-rendered', severity: 'warning', channel: 'render-loss',
        message: `Invalid transform of ${definition.name}; the core source node was retained` })
      break
    }
    const failure = replaceResult(transformed, node, input, definition, pass)
    if (failure === null) return transformed
    noteFailed(node, definition, failure, pass.findings)
    break
  }
  replaceChildren(node, pass)
  return node
}

/** C2-X-050: the finding of a transform that gave no result; the core node stays. */
function noteFailed(node: Node, definition: ExtensionDefinition, error: unknown, findings: Findings): void {
  const detail = error instanceof Error ? error.message : String(error)
  addFinding(findings, node, { code: 'extension-transform-failed', severity: 'warning', channel: 'render-loss',
    message: `The extension ${definition.name} transform failed: ${detail}; the core source node was retained` })
}

/** Notes a claim and claims the nodes in its result. Returns why they cannot be claimed, with all of it taken back. */
function replaceResult(transformed: BlockExtensionNode | InlineExtensionNode, node: Node, input: ExtensionClaim,
  definition: ExtensionDefinition, pass: Pass): Error | null {
  const { chain, findings, undo } = pass
  const noted = findings.entries.length
  const done = undo.length
  noteReplaced(node, transformed, pass)
  noteBuilt(transformed, input, pass)
  const link = linkClaim(node, input, chain, pass.claimed)
  pass.chain = link
  try {
    replaceChildren(transformed, pass)
    return null
  } catch (error) {
    // Results in results can nest deeper than the call stack, each of them valid alone.
    const tooDeep = chain === null && error instanceof RangeError
    const endless = error instanceof EndlessClaim && error.link === link ? error : null
    if (!tooDeep && endless === null) throw error
    findings.entries.length = noted
    findings.nodes.length = noted
    for (const takeBack of undo.splice(done).reverse()) takeBack()
    if (endless === null) return new Error('its result is nested too deep')
    const failed = pass.failed.get(input.source.body) ?? []
    pass.failed.set(input.source.body, [...failed, { definition, input, error: endless }])
    return endless
  } finally {
    pass.chain = chain
    if (chain === null) {
      undo.length = 0
      pass.failed.clear()
    }
  }
}

function noteReplaced(node: Node, transformed: Node, pass: Pass): void {
  if (node.type === 'code_block' && node.caption !== undefined) pass.captioned.set(transformed, node)
  noteClaimed(node, transformed)
  pass.claimed.set(transformed, node)
  pass.undo.push(() => {
    pass.captioned.delete(transformed)
    pass.claimed.delete(transformed)
    CLAIMED_BY.delete(node)
  })
}

/** C2-X-024: `block` without its attribute block if it is the claimed `node` or a copy of it; a div keeps the class of its name. */
function withoutClaimedAttributes(block: Block, node: Node): Block {
  if (block.attrs === undefined && block.lang === undefined) return block
  const bare = { ...block }
  delete bare.attrs
  delete bare.lang
  if (block !== node) {
    const claimed = { ...node }
    delete claimed.attrs
    delete claimed.lang
    if (!heldBy(block, node) || !treesEqual(bare, claimed)) return block
  }
  const name = block.type === 'div' ? block.attrs?.classes?.[0] : undefined
  return name === undefined ? bare : { ...bare, attrs: { classes: [name] } }
}

/** Whether `node` holds each part of the attribute block of `block`. A transform can have left one out, or all but the name of a div. */
function heldBy(block: Block, node: Node): boolean {
  const attrs = (of: Attrs | undefined): SpanNode => ({ type: 'span', children: [], ...(of === undefined ? {} : { attrs: of }) })
  const name = block.type === 'div' ? node.attrs?.classes?.[0] : undefined
  return (block.lang === undefined || block.lang === node.lang) &&
    (block.attrs === undefined || treesEqual(attrs(block.attrs), attrs(node.attrs)) ||
      (name !== undefined && treesEqual(attrs(block.attrs), attrs({ classes: [name] }))))
}

function attachClaim(transformed: BlockExtensionNode | InlineExtensionNode,
  input: ExtensionClaim, node: Node): void {
  transformed.source = input.source
  if (input.attrs !== undefined) {
    const attrs = input.form === 'div' ? remainingAttrs(input.attrs) : input.attrs
    if (attrs !== undefined) transformed.attrs = attrs
  }
  // C2-I-029, C2-X-024: the language is a part of the attribute block too.
  if (node.lang !== undefined) transformed.lang = node.lang
  // `validTransform` refuses a node without its fallback later.
  if (transformed.type === 'block_extension' && Array.isArray(transformed.fallback)) {
    transformed.fallback = transformed.fallback.map((block) => withoutClaimedAttributes(block, node))
  }
  if (node.pos !== undefined) transformed.pos = node.pos
}

export function remainingAttrs(attrs: Attrs): Attrs | undefined {
  const classes = attrs.classes?.slice(1)
  if (attrs.id === undefined && attrs.keyValues === undefined && (classes?.length ?? 0) === 0) return undefined
  return { ...(attrs.id === undefined ? {} : { id: attrs.id }),
    ...(attrs.keyValues === undefined ? {} : { keyValues: attrs.keyValues }),
    ...(classes === undefined || classes.length === 0 ? {} : { classes }) }
}

function slotParent(node: Node, step: string): ParentSlot | undefined {
  if ((node.type !== 'block_extension' && node.type !== 'inline_extension') || !step.startsWith('slots/')) return undefined
  return { name: node.name, slot: step.slice(6).replaceAll('~1', '/').replaceAll('~0', '~') }
}

function replaceChildren(node: Node, pass: Pass): void {
  if (node.type === 'block_extension') protectFallback(node, pass)
  forEachSlot(node, (nodes, step) => {
    if ((node.type === 'block_extension' || node.type === 'inline_extension') && step === 'fallback') return
    const parent = slotParent(node, step)
    for (const [at, child] of nodes.entries()) {
      const replacement = replace(child, pass, parent)
      if (replacement === child) continue
      Reflect.set(nodes, at, replacement)
      if (pass.chain !== null) pass.undo.push(() => { Reflect.set(nodes, at, child) })
    }
  })
}

/**
 * C2-A-017, C2-N-016: the root declares each qualified extension that a node of the tree names, a name once, the
 * nodes of expanded includes counted too.
 */
export function declareExtensions(document: DocumentNode, definitions: readonly ExtensionDefinition[]): void {
  const used = new Map<string, string>()
  // A chain of includes is deeper than the call stack (C2-A-171).
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'block_extension' || node.type === 'inline_extension') && node.name.includes('.') &&
      node.version !== undefined) used.set(node.name, node.version)
    const below: Node[] = []
    forEachSlot(node, (nodes) => { append(below, nodes) })
    pushReversed(pending, below)
  }
  if (used.size > 0) document.extensions = [...used].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, version]) => declarationOf(name, version, definitions.find((entry) => entry.name === name)))
}

/** C2-X-005: a separate pass claims core nodes after the core parse. */
export function applyExtensions(parsed: ParsedTree, definitions: readonly ExtensionDefinition[], spell: ClaimSpeller): ParsedTree {
  if (definitions.length === 0) return parsed
  const document = parsed.document
  const sourceNames = parsed.facts?.sourceNames ?? null
  const findings: Findings = { entries: [], nodes: [] }
  const pass = createPass(definitions, sourceNames, findings)
  const previous = scope
  const previousSource = authoredSource
  const previousSpelling = spelling
  const previousLines = claimLines
  const previousDivClaims = divClaims
  spelling = spell
  claimLines = new ClaimLines()
  divClaims = { sourceNames, names: new Set(definitions.flatMap(({ matcher }) => matcher?.form === 'div' ? [matcher.name] : [])) }
  scope = parsed.facts === null ? NO_SCOPE
    : { abbreviations: parsed.facts.scope.abbreviations, linkKeys: parsed.facts.scope.linkKeys ?? NO_SCOPE.linkKeys }
  authoredSource = typeof parsed.source === 'string' ? {
    source: parsed.source, bytes: new TextEncoder().encode(parsed.source), lines: parsed.source.split('\n'),
  } : null
  try {
    for (const [at, child] of document.children.entries()) {
      Reflect.set(document.children, at, replace(child, pass))
    }
  } finally {
    scope = previous
    authoredSource = previousSource
    spelling = previousSpelling
    claimLines = previousLines
    divClaims = previousDivClaims
  }
  declareExtensions(document, definitions)
  if (parsed.facts === null || (findings.entries.length === 0 && pass.captioned.size === 0)) return parsed
  const { addFindings: original, markupLine } = parsed.facts
  return { document, facts: { ...parsed.facts, markupLine: (node) => markupLine(pass.captioned.get(node) ?? node),
    addFindings(target, linesAbove) {
    original(target, linesAbove)
    for (let at = 0; at < findings.entries.length; at++) {
      const entry = findings.entries[at]
      if (entry !== undefined) addFinding(target, findings.nodes[at] ?? null, entry)
    }
  } } }
}
