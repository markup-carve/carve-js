// Values and escape requests compared during one writer repair pass.
import { AST_RESULTS } from './ast-tables.ts'
import { childNodes, isRecord, type Attrs, type Node, type TextNode, titleOf } from './ast.ts'
import { isAsciiPunctuation } from './unicode.ts'
import { spelledValue } from './write-attributes.ts'
import type { SpelledCells } from './table-grid.ts'
import type { Check } from './write-check-state.ts'
import { firstFrom } from './write-inline-text.ts'

// C2-A-162: positions and the results of resolution are not compared.
const NODE_SLOTS: readonly string[] = ['children', 'caption']
const IGNORED_DATA = new Set(['carve.source', 'carve.style', 'carve.annotation'])

/** C2-A-193: whether the writer ignores the namespace `name`. */
export const isIgnoredData = (name: string): boolean => IGNORED_DATA.has(name)

/** C2-A-193: the names of the `data` of `node` that the writer does not ignore. */
export function ownData(node: Node): string[] {
  return Object.keys(node.data ?? {}).filter((key) => !IGNORED_DATA.has(key))
}

type Fields = Record<string, unknown>
type ComparedValue = string | number | boolean | object | null | undefined

function sameList(a: readonly ComparedValue[], b: unknown): boolean {
  return Array.isArray(b) && a.length === b.length && a.every((item, at) => sameValue(item, b[at]))
}

function sameFields(left: Fields, right: Fields): boolean {
  for (const name in left) if (!skipped(left, name, null) && left[name] !== undefined && !sameValue(left[name], right[name])) return false
  for (const name in right) if (!skipped(right, name, null) && right[name] !== undefined && left[name] === undefined) return false
  return true
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return sameList(a, b)
  return isRecord(a) && isRecord(b) ? sameFields(a, b) : a === b
}

/** C2-A-162: whether `name` is a count that a mark gives. */
function isSpelled(spelled: SpelledCells | null, cell: Fields, name: string): boolean {
  return (name === 'colspan' || name === 'rowspan') && spelled !== null && spelled.gives(cell, name)
}

/** C2-A-162: only typed nodes have geometry and the generated resolution results. */
function skipped(node: Fields, name: string, spelled: SpelledCells | null): boolean {
  const type = node['type']
  if (typeof type !== 'string') return false
  // C2-A-228: the writer ignores a host node id as it ignores `data`.
  if (name === 'id') return true
  if (!AST_RESULTS.has(type)) return false
  if (name === 'pos' || name === 'segments' || name === 'srcByteLength') return true
  const result = AST_RESULTS.get(type)?.find((entry) => entry.field === name)
  if (result === undefined) return false
  if (result.when === 'reference use') return node['key'] !== undefined
  if (result.when === 'derived from authored span mark') return isSpelled(spelled, node, name)
  return true
}

function isCompared(spelled: SpelledCells | null, node: Node, name: string): boolean {
  if (NODE_SLOTS.includes(name)) return false
  if (name === 'data' && node.data !== undefined && ownData(node).length === 0) return false
  if (name === 'title') return titleOf(node) === undefined
  return !isRecord(node) || !skipped(node, name, spelled)
}

/**
 * C2-W-136, C2-W-050: the `attrs` of `e` as the parse holds them: without the keys the writer reported and did not
 * write, and with each value in the spelling the writer gave it.
 */
function writtenAttrs(c: Check, e: Node): Attrs | Fields | undefined {
  const keys = c.w.lostKeys.get(e)
  const attrs = e.attrs
  if (attrs === undefined) return attrs
  const respelled = attrs.keyValues?.some(([, value]) => value.includes('\n')) === true
  if (keys === undefined && !respelled) return attrs
  const keyValues = (attrs.keyValues ?? []).filter(([key]) => keys === undefined || !keys.includes(key))
    .map(([key, value]): [string, string] => [key, spelledValue(value)])
  const rest: Fields = { ...attrs, keyValues: keyValues.length === 0 ? undefined : keyValues }
  return rest['id'] === undefined && (attrs.classes ?? []).length === 0 && keyValues.length === 0 ? undefined : rest
}

/** The name of the first field in which `e` and `a` differ, or null. */
export function differingField(c: Check, e: Node, a: Node): string | null {
  // Every node is a record; the guard gives the fields of both by name.
  if (!isRecord(e) || !isRecord(a)) return null
  for (const name in e) if (losesField(c, e, a, name)) return name
  for (const name in a) if (gainsField(c, e, a, name)) return name
  return null
}

/** The names of all fields in which `e` and `a` differ, those of `e` first. */
export function differingFields(c: Check, e: Node, a: Node): string[] {
  if (differingField(c, e, a) === null || !isRecord(e) || !isRecord(a)) return []
  const names: string[] = []
  // A supplied node may inherit a field, as in `differingField`.
  for (const name in e) if (losesField(c, e, a, name)) names.push(name)
  for (const name in a) if (gainsField(c, e, a, name)) names.push(name)
  return names
}

function losesField(c: Check, e: Node & Fields, a: Node & Fields, name: string): boolean {
  const value = name === 'attrs' ? writtenAttrs(c, e) : e[name]
  return value !== undefined && value !== a[name] && isCompared(c.spelled, e, name) && !sameValue(value, a[name])
}

function gainsField(c: Check, e: Node & Fields, a: Node & Fields, name: string): boolean {
  return a[name] !== undefined && e[name] === undefined && isCompared(c.parsedSpelled, a, name)
}

/** Asks for the other spelling of `node`. */
export function changeForm(c: Check, node: Node): void {
  c.forms.push(node)
  c.respelled.add(node)
}

export function mark(c: Check, node: TextNode, at: number, escaped: boolean): void {
  const marks = c.marks.get(node) ?? new Map<number, boolean>()
  marks.set(at, escaped)
  c.marks.set(node, marks)
}

export function isEscaped(c: Check, node: TextNode, at: number): boolean {
  const asked = c.marks.get(node)?.get(at)
  if (asked !== undefined) return asked
  const written = c.w.escapes.get(node) ?? []
  return written[firstFrom(written, at)] === at
}

/** The text that starts `node`: itself, or the first child of each node below it. Null where that is no text. */
export function firstTextBelow(node: Node): TextNode | null {
  let at: Node | undefined = node
  while (at !== undefined && at.type !== 'text') at = childNodes(at)[0]
  return at ?? null
}

/** Asks for a backslash before the character `at` of the text node. False where that character takes none. */
export function escapeAt(c: Check, node: TextNode, at: number): boolean {
  const value = node.value
  if (at < 0 || at >= value.length || !isAsciiPunctuation(value.charCodeAt(at)) || isEscaped(c, node, at)) return false
  c.escapes.push([node, at])
  mark(c, node, at, true)
  return true
}
