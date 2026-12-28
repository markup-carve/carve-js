// Random single mutations of the trees of every example of the specification, through `decodeTree`. The only
// allowed outcomes are a refusal with a `CarveTreeError` whose path leads into the mutant (C2-A-167), or an
// accepted tree that `render` and `writeWithDiagnostics` then take without throwing. Anything else is printed and fails.
//   node scripts/fuzz-tree.ts [--count N] [--seed S] [--report N]
// A mutation picks one object or list anywhere in the tree, positions included, and then deletes a field, sets
// it to null, a number, a list, an object or a long string, adds an unknown field, swaps the type of a node, or
// nests a node in itself 300 levels deep. One mutant in ten instead sets a field of fixed values to a value that
// is valid for another node type (C2-A-050): if the reader accepts it, it must render as the tree it came from.
// The same seed gives the same mutants.
import { isMain } from './is-main.mjs'
import { CARVE_SOURCES } from './corpus.ts'
import { CarveTreeError, decodeTree, encodeTree, parse, render, tabsExtensions, writeWithDiagnostics } from '../src/index.ts'
import { NODE_TABLE } from '../src/ast-validate.ts'

function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : fallback
}

type Json = null | boolean | number | string | Json[] | { [name: string]: Json }
type Container = Json[] | { [name: string]: Json }

const NEST_DEPTH = 300
const ENUM_SHARE = 0.1
const LONG_STRING = 'x'.repeat(1 << 16)
const TYPES = [...NODE_TABLE.RULES.keys(), 'ruby_pair', 'escaped_text', 'unknown']
const COMMON = ['attrs', 'data', 'pos', 'segments', 'metadata', 'dir', 'lang']

/** The fields a node of `type` may carry (C2-A-050), so a mutation reaches past the check for unknown fields. */
function fieldsOf(type: Json): string[] {
  const rule = typeof type === 'string' ? NODE_TABLE.RULES.get(type) : undefined
  return rule === undefined ? COMMON : [...rule[1], ...rule[2], ...COMMON, 'children']
}

const DIGEST = `sha256:${'0'.repeat(64)}`
const TEXT = { type: 'text', value: 'a' }
const PARAGRAPH = { type: 'paragraph', children: [TEXT] }

// Supplied trees with the node types and fields that no example parses to, so the mutations reach them too.
const SEEDS: Json[] = [
  {
    type: 'document', astVersion: '3.0', resources: [{ id: 'r', mediaType: 'image/png', digest: DIGEST, href: 'a.png', size: 3 }],
    extensions: [{ name: 'org.example.x', required: false, version: '1', slots: ['s'] }], metadata: { title: [TEXT] },
    children: [
      {
        type: 'block_extension', name: 'org.example.x', version: '1', props: { a: 1 }, slots: { s: [PARAGRAPH] },
        fallback: [PARAGRAPH], payload: [{ format: 'text/plain', value: 'p' }], resourceIds: ['r'], children: [PARAGRAPH],
      },
      {
        type: 'paragraph', data: { 'org.example.x': 1 }, children: [
          {
            type: 'inline_extension', name: 'org.example.x', version: '1',
            payload: [{ format: 'application/json', value: { a: [1] } }], fallback: [TEXT],
            slots: { s: [TEXT] }, resourceIds: ['r'], children: [TEXT],
          },
          { type: 'ruby', pairs: [{ type: 'ruby_pair', attrs: { id: 'pair' }, base: [TEXT], annotation: [TEXT] }] },
          { type: 'image', resourceId: 'r', alt: 'a', tooltip: 't', longDescription: [PARAGRAPH] },
          { type: 'math', display: true, value: 'x', numberPrefix: 'Eq.', number: 1 },
          {
            type: 'citation_group', raw: '[@a]', children: [
              {
                type: 'citation', key: 'a', namespace: 'citation', mode: 'author-in-text',
                prefix: [TEXT], locator: { label: 'page', children: [TEXT] }, suffix: [TEXT],
              },
            ],
          },
          { type: 'link', key: 'k', namespace: 'link', refForm: 'full', href: '/u', children: [TEXT] },
          { type: 'xref', key: 'h', namespace: 'heading', href: '#h', display: 'title' },
        ],
      },
      { type: 'code_block', value: 'x\n', syntax: 'js', title: [{ type: 'emphasis', children: [TEXT] }], groupLabel: 'g' },
      { type: 'directive', kind: 'toc', tocTarget: 'headings', title: [TEXT], children: [] },
      { type: 'block_quote', caption: { type: 'caption', short: [TEXT], children: [PARAGRAPH] }, children: [PARAGRAPH] },
      { type: 'include', path: "a'b.crv", section: 's', options: { lines: '1-2', code: true, cols: ['a', 'b'] } },
      { type: 'link_reference_definition', key: 'k', namespace: 'link', href: '/u', tooltip: 'Title' },
      { type: 'citation_definition', key: 'a', namespace: 'citation', children: [],
        metadata: { bibliography: { title: [TEXT], authors: ['A'] } } },
      { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [
        { type: 'list_item', task: { mark: 'x' }, children: [PARAGRAPH] }, { type: 'list_item', children: [PARAGRAPH] },
      ] },
      { type: 'table', columns: [{ type: 'table_column' }], children: [
        { type: 'table_head', children: [{ type: 'table_row', children: [
          {
            type: 'table_cell', header: true, scope: 'col', attrs: { id: 'head' },
            children: [{ type: 'cell_paragraph', children: [TEXT] }],
          },
        ] }] },
        { type: 'table_body', children: [{ type: 'table_row', children: [
          { type: 'table_cell', header: false, headerIds: ['head'], children: [{ type: 'cell_paragraph', children: [] }] },
        ] }] },
      ] },
    ],
  },
  {
    astVersion: '3.1', extensions: [{ name: 'org.example.y', version: '1', required: false, slots: [] }],
    document: { type: 'document', astVersion: '3.1', children: [PARAGRAPH] },
  },
  { type: 'document', astVersion: '3.0', extensions: [{ name: 'test.unknown', version: '1', required: false, slots: [] }],
    children: [{ type: 'block_extension', name: 'test.unknown', version: '1', children: [],
      fallback: [PARAGRAPH], props: { title: 'unknown' } }] },
  { type: 'document', astVersion: '3.0', extensions: [{ name: 'test.nested', version: '1', required: false, slots: [] }],
    children: [{ type: 'block_extension', name: 'test.nested', version: '1', fallback: [],
      children: [{ type: 'block_extension', name: 'test.nested', version: '1', children: [], fallback: [PARAGRAPH] }] }] },
]

const INVALID_EXTENSION_NODES: Json[] = [
  { type: 'block_extension', name: 'test.unknown', version: '1', children: [] },
]

for (const seed of SEEDS) decodeTree(JSON.stringify(seed))

/** A generator of 32-bit numbers (mulberry32), so a seed names its mutants. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(next: () => number, list: readonly T[]): T {
  return list[Math.floor(next() * list.length)]!
}

function isContainer(value: Json): value is Container {
  return typeof value === 'object' && value !== null
}

/** Every object and list of `value`, the root included. */
function containers(value: Json, out: Container[]): Container[] {
  if (!isContainer(value)) return out
  out.push(value)
  for (const inner of Object.values(value)) containers(inner, out)
  return out
}

function replacement(next: () => number, node: Json, nodes: readonly Json[]): Json {
  const other = pick(next, nodes)
  const values: Json[] = [
    null, 7, -1, 1.5, 0, true, '', LONG_STRING, 'r', 'javascript:x', '3.0', 'html', [], [null], [{}], [7], ['r'], [node],
    [other], other, {}, { a: null }, { format: 'text/plain', value: null }, [{ format: 'x', value: 'y' }],
    [{ type: 'ruby_pair', base: [other], annotation: [] }], [['k', 'v']], [['id', 'x']], { keyValues: [['k', 7]] },
  ]
  return pick(next, values)
}

/** Nests a copy of `node` in itself, 300 levels deep, through its children or a field that holds nodes. */
function nested(node: { [name: string]: Json }, field: string): Json {
  let inner: Json = structuredClone(node)
  for (let level = 0; level < NEST_DEPTH; level++) inner = { ...node, [field]: field === 'caption' ? inner : [inner] }
  return inner
}

function mutateList(next: () => number, target: Json[], nodes: readonly Json[]): string {
  if (target.length === 0 || next() < 0.2) {
    target.push(replacement(next, target[0] ?? null, nodes))
    return 'append to a list'
  }
  const at = Math.floor(next() * target.length)
  if (next() < 0.5) {
    target.splice(at, 1)
    return 'delete an entry'
  }
  target[at] = replacement(next, target[at]!, nodes)
  return 'replace an entry'
}

/** Mutates the object `target` in place and returns a description. */
function mutateObject(next: () => number, target: { [name: string]: Json }, nodes: readonly Json[]): string {
  const names = Object.keys(target)
  const choice = next()
  const node = typeof target['type'] === 'string'
  if (node && choice < 0.15) {
    target['type'] = pick(next, TYPES)
    return 'swap the type'
  }
  if (node && choice < 0.25) {
    const field = pick(next, ['children', 'children', 'fallback', 'title', 'caption'])
    const inner = nested(target, field)
    target[field] = field === 'caption' ? inner : [inner]
    return `nest in itself through ${field}`
  }
  if (names.length === 0 || choice < 0.45) {
    const field = next() < 0.1 ? 'unknownField' : pick(next, fieldsOf(target['type'] ?? null))
    target[field] = replacement(next, null, nodes)
    return `set ${field}`
  }
  const name = pick(next, names)
  if (choice < 0.6) {
    Reflect.deleteProperty(target, name)
    return `delete ${name}`
  }
  target[name] = replacement(next, target[name]!, nodes)
  return `replace ${name}`
}

/** Applies one mutation to a copy of `tree` and returns it with a description. `nodes` are nodes of any tree. */
function mutate(next: () => number, tree: Json, nodes: readonly Json[]): [Json, string] {
  const copy = structuredClone(tree)
  const all = containers(copy, [])
  const own = all.filter((value) => !Array.isArray(value) && typeof value['type'] === 'string')
  const target = pick(next, next() < 0.5 && own.length > 0 ? own : all)
  return [copy, Array.isArray(target) ? mutateList(next, target, nodes) : mutateObject(next, target, nodes)]
}

/** Every value an enum field takes on any node type, by field name. */
const ENUM_VALUES = new Map<string, Set<string>>()
for (const [key, values] of NODE_TABLE.ENUMS) {
  const field = key.slice(key.indexOf('.') + 1)
  const all = ENUM_VALUES.get(field) ?? new Set<string>()
  for (const value of values) all.add(value)
  ENUM_VALUES.set(field, all)
}

/** The values the node table allows for `field` on a node of `type`. */
function enumValues(type: string, field: string): readonly string[] {
  return NODE_TABLE.ENUMS.get(`${type}.${field}`) ?? NODE_TABLE.ENUMS.get(`*.${field}`) ?? []
}

/**
 * Sets one enum field of a node of a copy of `tree` to a value that the node table allows on another
 * node type and not on this one. Null where the tree has no such field.
 */
function swapEnum(next: () => number, tree: Json): [Json, string] | null {
  const copy = structuredClone(tree)
  const choices: [{ [name: string]: Json }, string, string[]][] = []
  for (const value of containers(copy, [])) {
    if (Array.isArray(value) || typeof value['type'] !== 'string') continue
    for (const field of Object.keys(value)) {
      const all = ENUM_VALUES.get(field)
      if (all === undefined || typeof value[field] !== 'string') continue
      const own = enumValues(value['type'], field)
      const others = [...all].filter((option) => !own.includes(option))
      if (others.length > 0) choices.push([value, field, others])
    }
  }
  if (choices.length === 0) return null
  const [target, field, others] = pick(next, choices)
  const value = pick(next, others)
  target[field] = value
  return [copy, `set ${String(target['type'])}.${field} to ${JSON.stringify(value)}`]
}

/** An accepted mutant of `swapEnum` holds a value the node table refuses, so it must render as the tree it came from. */
function checkEnum(mutant: Json, original: Json, what: string, counts: Counts): void {
  const json = JSON.stringify(mutant)
  let document
  try {
    document = decodeTree(json)
  } catch (error) {
    if (error instanceof CarveTreeError && pathLeadsInto(mutant, error.path)) counts.refused++
    else counts.bugs.push(`decode, ${what}: ${describeError(error)}\n    ${json.slice(0, 400)}`)
    return
  }
  counts.accepted++
  counts.swapsAccepted++
  if (render(document) !== render(decodeTree(JSON.stringify(original)))) {
    counts.bugs.push(`accepted a value of another node type that changes the HTML, ${what}\n    ${json.slice(0, 400)}`)
  }
}

/** Whether every step of `path` but the last leads to a value of `tree`. */
function pathLeadsInto(tree: Json, path: string): boolean {
  if (path === '') return true
  const steps = path.split('/').slice(1).map((step) => step.replaceAll('~1', '/').replaceAll('~0', '~'))
  let value: Json = tree
  for (const step of steps.slice(0, -1)) {
    if (!isContainer(value)) return false
    value = (value as Record<string, Json>)[step] ?? null
  }
  return isContainer(value)
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message.split('\n')[0]!.slice(0, 200)}` : String(error)
}

interface Counts {
  mutants: number
  accepted: number
  refused: number
  bugs: string[]
  /** The mutants of `swapEnum`, and how many of them the reader accepted. */
  swaps: number
  swapsAccepted: number
}

function check(mutant: Json, what: string, counts: Counts): void {
  const json = JSON.stringify(mutant)
  let document
  try {
    document = decodeTree(json)
  } catch (error) {
    if (error instanceof CarveTreeError && pathLeadsInto(mutant, error.path)) {
      counts.refused++
      return
    }
    counts.bugs.push(`decode, ${what}: ${describeError(error)}\n    ${json.slice(0, 400)}`)
    return
  }
  counts.accepted++
  for (const [stage, run] of [['render', render], ['writeWithDiagnostics', writeWithDiagnostics]] as const) {
    try {
      run(document)
    } catch (error) {
      counts.bugs.push(`${stage} of an accepted tree, ${what}: ${describeError(error)}\n    ${json.slice(0, 400)}`)
    }
  }
}

if (isMain(import.meta.url)) {
  const count = Number(option('count', '200000'))
  const seed = Number(option('seed', '1'))
  const report = Number(option('report', '20'))
  const examples = CARVE_SOURCES
  const treeOf = (src: string, positions: boolean): Json => JSON.parse(encodeTree(parse(src, { positions }))) as Json
  const parsed = examples.flatMap(({ input }) => [treeOf(input, true), treeOf(input, false)])
  const tabs = ':::: tabs\n::: tab "One"\nBody\n:::\n::::\n'
  parsed.push(JSON.parse(encodeTree(parse(tabs, { extensions: tabsExtensions, positions: true }))) as Json)
  parsed.push(JSON.parse(encodeTree(parse(tabs, { extensions: tabsExtensions, positions: false }))) as Json)
  for (const seed of SEEDS) decodeTree(JSON.stringify(seed))
  // The seeds hold the rare types, so they are taken as often as all examples together.
  const trees = [...parsed, ...Array.from({ length: parsed.length }, (_, at) => SEEDS[at % SEEDS.length]!)]
  const nodes = [...trees.flatMap((tree) => containers(tree, [])
    .filter((value) => !Array.isArray(value) && typeof value['type'] === 'string')),
    ...INVALID_EXTENSION_NODES]
  const next = random(seed)
  const counts: Counts = { mutants: 0, accepted: 0, refused: 0, bugs: [], swaps: 0, swapsAccepted: 0 }
  const started = Date.now()
  for (; counts.mutants < count; counts.mutants++) {
    const tree = pick(next, trees)
    const swapped = next() < ENUM_SHARE ? swapEnum(next, tree) : null
    if (swapped !== null) {
      counts.swaps++
      checkEnum(swapped[0], tree, swapped[1], counts)
      continue
    }
    const [mutant, what] = mutate(next, tree, nodes)
    check(mutant, what, counts)
  }
  console.log(`${counts.mutants} mutants of ${trees.length} trees (seed ${seed}): ${counts.refused} refused with a path, `
    + `${counts.accepted} accepted, ${counts.bugs.length} failures, ${Date.now() - started} ms; `
    + `${counts.swaps} of them set a value of another node type, ${counts.swapsAccepted} of those accepted`)
  for (const bug of counts.bugs.slice(0, report)) console.log(`  ${bug}`)
  process.exitCode = counts.bugs.length > 0 ? 1 : 0
}
