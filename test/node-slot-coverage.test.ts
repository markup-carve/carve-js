// C2-A-026 (carve#7524): the writer, its escape rounds and the importers handle every `inlines` and `blocks` slot
// of `kinds` in data/node-slots.json. A slot is probed with text that needs escapes; each path must carry it through
// or report a loss for it. A slot added to the schema fails here until it has a sample tree and passes.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readClauseCases } from '../scripts/clause-cases.ts'
import { importDocument } from '../public/formats.ts'
import type { ImportFormat } from '../public/formats.ts'
import { exportTo } from '../src/export/index.ts'
import {
  decodeTree, type Diagnostic, type DocumentNode, encodeTree, parse, render, writeWithDiagnostics,
} from '../src/index.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }
type Step = string | number

interface Slot { type: string, path: string, kind: 'inlines' | 'blocks' }
interface Sample { tree: JsonObject, at: Step[] }

const DATA = join(import.meta.dirname, '../data')
const read = (path: string): Json => JSON.parse(readFileSync(join(DATA, path), 'utf8')) as Json
const asJson = (tree: DocumentNode): Json => JSON.parse(encodeTree(tree)) as Json
/** C2-A-161: the tree a reader takes from the JSON, refused where it is no valid tree. */
const asTree = (json: Json): DocumentNode => decodeTree(JSON.stringify(json))

/** The derived slots no writer spells: an expanded include is written as its directive alone (C2-N-080). */
const NOT_WRITTEN: ReadonlyMap<string, string> = new Map([['include.children', 'C2-N-080']])

/** Importer gaps with their tickets; an entry that passes fails, so a fixed gap leaves this list. */
const HELD_IMPORTS: ReadonlyMap<string, string> = new Map()

/** Text that needs escapes in Carve, and a plain word that every format spells as itself. */
const PROBE = '`a b` x `c *p* q* :x: \\u'
const MARKER = 'Zq9marker'
const LOSSES: ReadonlySet<string> = new Set(['field-unspellable', 'structure-unspellable', 'writer-refused'])

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function slotList(): Slot[] {
  const kinds = (read('node-slots.json') as { kinds: Record<string, Record<string, { kind: string }>> }).kinds
  const slots: Slot[] = []
  for (const [type, paths] of Object.entries(kinds)) {
    for (const [path, entry] of Object.entries(paths)) {
      if (entry.kind === 'inlines' || entry.kind === 'blocks') slots.push({ type, path, kind: entry.kind })
    }
  }
  return slots
}

function withoutPositions(value: Json): Json {
  if (Array.isArray(value)) return value.map(withoutPositions)
  if (!isObject(value)) return value
  const copy: JsonObject = {}
  for (const [key, field] of Object.entries(value)) if (key !== 'pos' && key !== 'segments') copy[key] = withoutPositions(field)
  return copy
}

function fieldAt(node: JsonObject, path: string): Json | undefined {
  let value: Json | undefined = node
  for (const key of path.split('.')) value = isObject(value) ? value[key] : undefined
  return value
}

function setField(node: JsonObject, path: string, value: Json): void {
  const keys = path.split('.')
  const last = keys.pop()!
  let owner: Json | undefined = node
  for (const key of keys) owner = isObject(owner) ? owner[key] : undefined
  if (isObject(owner)) owner[last] = value
}

function nodeAt(tree: Json, at: readonly Step[]): JsonObject {
  let value: Json | undefined = tree
  for (const step of at) value = Array.isArray(value) ? value[step as number] : isObject(value) ? value[step as string] : undefined
  if (!isObject(value)) throw new Error(`no node at /${at.join('/')}`)
  return value
}

/** The document trees of the pinned corpus, then the trees of every example and clause case input. */
function* corpusTrees(): Generator<JsonObject> {
  const found: JsonObject[] = []
  const collect = (value: Json): void => {
    if (Array.isArray(value)) for (const item of value) collect(item)
    else if (isObject(value)) {
      if (value['type'] === 'document' && Array.isArray(value['children'])) found.push(value)
      else for (const field of Object.values(value)) collect(field)
    }
  }
  for (const directory of ['trees', 'conformance']) {
    for (const name of readdirSync(join(DATA, directory), { encoding: 'utf8', recursive: true })) if (name.endsWith('.json')) collect(read(`${directory}/${name}`))
  }
  const cases = readClauseCases<JsonObject & { id: string }>()
  yield* found
  for (const entries of [(read('conformance/examples.json') as { examples: Json[] }).examples, cases]) {
    for (const entry of entries) {
      if (!isObject(entry) || typeof entry['input'] !== 'string') continue
      try { yield asJson(parse(entry['input'], { positions: false })) as JsonObject }
      catch { /* an input the parse refuses has no tree */ }
    }
  }
}

function usable(tree: JsonObject): boolean {
  try {
    writeWithDiagnostics(asTree(tree))
    return true
  } catch { return false }
}

/** The first node of each slot's type, in a usable tree, whose slot is not empty. */
function harvest(slots: readonly Slot[]): Map<string, Sample> {
  const samples = new Map<string, Sample>()
  const byType = new Map<string, Slot[]>()
  for (const slot of slots) byType.set(slot.type, [...byType.get(slot.type) ?? [], slot])
  for (const raw of corpusTrees()) {
    const tree = withoutPositions(raw) as JsonObject
    let checked: boolean | undefined
    const visit = (value: Json, at: Step[]): void => {
      if (Array.isArray(value)) { value.forEach((item, index) => { visit(item, [...at, index]) }); return }
      if (!isObject(value)) return
      // The key of a collapsed or shortcut reference is its content, so a probe there would change the key too.
      if (value['refForm'] === 'collapsed' || value['refForm'] === 'shortcut') return
      for (const slot of byType.get(value['type'] as string) ?? []) {
        const key = `${slot.type}.${slot.path}`
        const content = fieldAt(value, slot.path)
        if (samples.has(key) || !Array.isArray(content) || content.length === 0) continue
        checked ??= usable(tree)
        if (checked) samples.set(key, { tree, at })
      }
      for (const [field, child] of Object.entries(value)) visit(child, [...at, field])
    }
    visit(tree, [])
    if (samples.size === slots.length) break
  }
  return samples
}

/** The sample with `value` as the only content of the slot. */
function probed(slot: Slot, sample: Sample, value: string): { tree: DocumentNode, pointer: string } {
  const tree = structuredClone(sample.tree)
  const text: Json = { type: 'text', value }
  const node = nodeAt(tree, sample.at)
  setField(node, slot.path, slot.kind === 'inlines' ? [text] : [{ type: 'paragraph', children: [text] }])
  // C2-X-027: a source record is written in place of the slots, so the slots are probed without it (C2-X-028).
  if (slot.type.endsWith('_extension')) delete node['source']
  return { tree: asTree(tree), pointer: sample.at.length === 0 ? '' : `/${sample.at.join('/')}` }
}

function textOf(value: Json | undefined): string {
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (!isObject(value)) return ''
  if (value['type'] === 'text') return value['value'] as string
  return Object.entries(value).filter(([key]) => key !== 'pos').map(([, field]) => textOf(field)).join('')
}

/** A loss reported for the probed node, a node inside it or a node that holds it. */
function lostAt(diagnostics: readonly Diagnostic[], pointer: string): boolean {
  return diagnostics.some((entry) => {
    if (!LOSSES.has(entry.code) && entry.channel !== 'render-loss') return false
    const path = entry.path ?? ''
    return path === pointer || path.startsWith(`${pointer}/`) || pointer.startsWith(`${path}/`) || path === ''
  })
}

const PARAGRAPH_SPELLING = writeWithDiagnostics({ type: 'document', astVersion: '3.0',
  children: [{ type: 'paragraph', children: [{ type: 'text', value: PROBE }] }] }).source.trimEnd()
const SLOTS = slotList()
const SAMPLES = harvest(SLOTS)
const key = (slot: Slot): string => `${slot.type}.${slot.path}`

describe('C2-A-026: the inline and block slots of node-slots.json', () => {
  it('has a sample tree for every slot', () => {
    expect(SLOTS.length).toBeGreaterThan(40)
    expect(SLOTS.filter((slot) => !SAMPLES.has(key(slot))).map(key)).toEqual([])
  })

  it.each(SLOTS.filter((slot) => !NOT_WRITTEN.has(key(slot))).map((slot) => [key(slot), slot] as const))(
    'the writer and its escape rounds (C2-W-088) carry %s or report its loss', (_, slot) => {
      const sample = SAMPLES.get(key(slot))
      if (sample === undefined) return
      const { tree, pointer } = probed(slot, sample, PROBE)
      const written = writeWithDiagnostics(tree)
      const carried = textOf(asJson(parse(written.source))).includes(PROBE)
      expect(carried || lostAt(written.diagnostics, pointer), written.source).toBe(true)
      // C2-W-088: every potential opener of a reported kind takes its backslash, in any leaf block as in a paragraph.
      if (carried && !lostAt(written.diagnostics, pointer)) expect(written.source).toContain(PARAGRAPH_SPELLING)
    })

  it.each(SLOTS.map((slot) => [key(slot), slot] as const))(
    'the HTML importer carries %s from its rendered HTML or reports its loss', (_, slot) => {
      const sample = SAMPLES.get(key(slot))
      if (sample === undefined) return
      const html = render(probed(slot, sample, MARKER).tree)
      if (!html.includes(MARKER)) return
      const imported = importDocument(html, { from: 'html' })
      const carried = textOf(asJson(imported.tree)).includes(MARKER)
      expect(carried || imported.diagnostics.some((entry) => entry.channel === 'render-loss'), html).toBe(true)
    })

  it.each(SLOTS.map((slot) => [key(slot), slot] as const))(
    'the GFM importer carries %s from its Markdown export or reports its loss', (_, slot) => {
      const sample = SAMPLES.get(key(slot))
      if (sample === undefined) return
      const markdown = exportTo('markdown', probed(slot, sample, MARKER).tree).output
      if (!markdown.includes(MARKER)) return
      for (const from of ['gfm'] as const satisfies readonly ImportFormat[]) {
        const imported = importDocument(markdown, { from })
        const carried = textOf(asJson(imported.tree)).includes(MARKER)
        const handled = carried || imported.diagnostics.some((entry) => entry.channel === 'render-loss')
        const held = HELD_IMPORTS.get(`${from} ${key(slot)}`)
        expect(handled, held ?? markdown).toBe(held === undefined)
      }
    })
})
