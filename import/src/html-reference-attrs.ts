// C2-H-224, C2-H-225: the attributes a link definition merged into a reference, which a render with `roundtrip`
// names in `data-carve-ref-attrs` so the import can give them back to the definition.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import type { Attrs, Inline, LinkReferenceDefinitionNode } from '../../src/index.ts'
import { emptyMemo, readAttributeBlock } from '../../src/attributes.ts'
import { attributeSink, emptyAttributes } from '../../src/ast-attributes.ts'
import { attr, ignoredCarrier, type HtmlContext, type MappedAttrs } from './html-dom.ts'

const REF_ATTRS = 'data-carve-ref-attrs'

/** The attributes and the language of a definition, with the carrier value that spelled them. */
export interface DefinitionAttrs { value: string, attrs: Attrs, lang?: string }

/** C2-I-028: the value read as one whole valid attribute block, or undefined; a repeated key keeps its last value (C2-A-035). */
function readBlock(value: string): DefinitionAttrs | undefined {
  const parts = emptyAttributes()
  if (!value.startsWith('{') || readAttributeBlock(value, 0, value.length, emptyMemo(), attributeSink(parts)) !== value.length) {
    return undefined
  }
  const attrs: Attrs = {
    ...(parts.id !== null ? { id: parts.id } : {}),
    ...(parts.classes.length > 0 ? { classes: parts.classes } : {}),
    ...(parts.keyValues.length > 0 ? { keyValues: parts.keyValues } : {}),
  }
  return { value, attrs, ...(parts.lang !== null ? { lang: parts.lang } : {}) }
}

/** A class the definition and the reference both give is written once (C2-H-141 with the class rule of C2-H-009). */
function uniqueClasses(classes: readonly string[] | undefined): string[] {
  return [...new Set(classes)]
}

/** C2-H-186: the element holds what the merge of C2-H-141 gives it with these definition attributes. */
function holdsMerge(mapped: MappedAttrs, read: DefinitionAttrs): boolean {
  const classes = mapped.attrs?.classes ?? []
  const prefix = uniqueClasses(read.attrs.classes)
  if (prefix.some((name, index) => classes[index] !== name)) return false
  if (read.attrs.id !== undefined && mapped.attrs?.id === undefined) return false
  return read.lang === undefined || mapped.lang !== undefined || hasLanguageKey(mapped.attrs)
}

/** C2-M-052: a `lang` that is no language tag, such as `en_US`, is held as a key. */
function hasLanguageKey(attrs: Attrs | undefined): boolean {
  return attrs?.keyValues?.some(([name]) => name.toLowerCase() === 'lang') ?? false
}

function fault(context: HtmlContext, key: string, read: DefinitionAttrs | undefined, mapped: MappedAttrs): string | undefined {
  if (read === undefined) return 'the value is no attribute block'
  if (!holdsMerge(mapped, read)) return 'the element does not hold the attributes of the definition'
  const first = context.definitionAttrs?.get(key)
  if (first === null || (first !== undefined && first.value !== read.value)) {
    return 'the first element of the key gives the definition other attributes'
  }
  return undefined
}

/**
 * C2-H-186, C2-H-225: the definition attributes `node` names for `key`, or undefined when it names none or the carrier
 * is ignored. The first element of each key decides what its rebuilt definition carries.
 */
function definitionAttrs(node: Html.Element, key: string, mapped: MappedAttrs, context: HtmlContext):
  DefinitionAttrs | undefined {
  const known = context.definitionAttrs ??= new Map()
  const value = attr(node, REF_ATTRS)
  const read = value === undefined ? undefined : readBlock(value)
  const reason = value === undefined ? undefined : fault(context, key, read, mapped)
  if (reason !== undefined) ignoredCarrier(context, node, REF_ATTRS, reason)
  const accepted = value === undefined || reason !== undefined || read === undefined ? undefined : heldKeys(read, mapped)
  if (!known.has(key)) known.set(key, accepted ?? null)
  return accepted
}

/** C2-H-225: a key the element does not hold, as one the render drops (C2-H-116, C2-H-161), is not the definition's. */
function heldKeys(read: DefinitionAttrs, mapped: MappedAttrs): DefinitionAttrs {
  const names = new Set((mapped.attrs?.keyValues ?? []).map(([name]) => name.toLowerCase()))
  if (heldLanguageKey(read, mapped.lang)) names.add('lang')
  const keyValues = read.attrs.keyValues?.filter(([name]) => names.has(name.toLowerCase()))
  if (keyValues?.length === read.attrs.keyValues?.length) return read
  const attrs: Attrs = { ...read.attrs }
  if (keyValues !== undefined && keyValues.length > 0) attrs.keyValues = keyValues
  else delete attrs.keyValues
  return { ...read, attrs }
}

/** C2-A-037: an authored `lang` key of a definition without a language part, which the element holds as its language. */
function heldLanguageKey(read: DefinitionAttrs, lang: string | undefined): boolean {
  if (lang === undefined || read.lang !== undefined) return false
  return read.attrs.keyValues?.some(([name, value]) => name.toLowerCase() === 'lang' && value === lang) ?? false
}

/** The key and the definition attributes each imported reference left out of its own (C2-H-225). */
const GIVEN = new WeakMap<object, { key: string, read: DefinitionAttrs }>()

/** The attributes an imported link or image keeps, and what the definition of its key gave it. */
export interface ReferenceAttrs { own: MappedAttrs, given?: { key: string, read: DefinitionAttrs } }

/** C2-H-186, C2-H-225: the attributes of the element of a reference, or of one that is none, split by their source. */
export function referenceAttrs(node: Html.Element, ref: { key: string } | undefined, mapped: MappedAttrs,
  context: HtmlContext): ReferenceAttrs {
  if (ref === undefined) {
    reportStrayCarrier(node, context)
    return { own: mapped }
  }
  const read = definitionAttrs(node, ref.key, mapped, context)
  if (read === undefined) return { own: mapped }
  // Only what the rebuilt definition keeps leaves the element: the first element of the key decides it.
  const kept = context.definitionAttrs?.get(ref.key) ?? read
  return { own: ownAttrs(mapped, kept), given: { key: ref.key, read } }
}

/** C2-H-186: the carrier on a link or image that is no reference (an autolink, a cross-reference) has no key to name. */
export function reportStrayCarrier(node: Html.Element, context: HtmlContext): void {
  if (attr(node, REF_ATTRS) !== undefined) ignoredCarrier(context, node, REF_ATTRS, 'there is no reference key')
}

/** Records what the definition gave each link or image of `nodes`, for `restoreUnheld`. */
export function withGiven<T extends Inline>(nodes: T[], { given }: ReferenceAttrs): T[] {
  if (given === undefined) return nodes
  for (const node of nodes) if (node.type === 'link' || node.type === 'image') GIVEN.set(node, given)
  return nodes
}

/** Keeps the record of `original` on a copy that a line-preserving container makes of it. */
export function copyGiven(original: object, copy: object): void {
  const given = GIVEN.get(original)
  if (given !== undefined) GIVEN.set(copy, given)
}


/**
 * C2-H-225: where no definition of a key is rebuilt (C2-H-198, or no element of the key has a destination), the
 * attributes its carrier named stay on each reference, as without the carrier.
 */
export function restoreUnheld(nodes: unknown, kept: ReadonlySet<string>): void {
  if (typeof nodes !== 'object' || nodes === null) return
  const given = GIVEN.get(nodes)
  const node = nodes as { attrs?: Attrs, lang?: string }
  if (given !== undefined && !kept.has(given.key)) {
    const { read } = given
    const attrs = merged(node.attrs ?? {}, read.attrs)
    if (attrs !== undefined) node.attrs = attrs
    if (node.lang === undefined && read.lang !== undefined && !hasLanguageKey(node.attrs)) node.lang = read.lang
    GIVEN.delete(nodes)
  }
  for (const value of Object.values(nodes)) if (typeof value === 'object') restoreUnheld(value, kept)
}

/** C2-H-191: the rebuilt definition takes the attributes and the language its first element named. */
export function withDefinitionAttrs(definition: LinkReferenceDefinitionNode, context: HtmlContext): LinkReferenceDefinitionNode {
  const read = context.definitionAttrs?.get(definition.key)
  if (read === undefined || read === null) return definition
  const attrs = Object.keys(read.attrs).length > 0 ? { attrs: structuredClone(read.attrs) } : {}
  return { ...definition, ...attrs, ...(read.lang !== undefined ? { lang: read.lang } : {}) }
}

/**
 * C2-H-225: the attributes the reference keeps, those the merge needs beside the definition's: the definition classes
 * leave the front, and an id, a language and each key equal to the definition's leave too.
 */
function ownAttrs(mapped: MappedAttrs, read: DefinitionAttrs | undefined): MappedAttrs {
  if (read === undefined) return mapped
  const result: MappedAttrs = { ...mapped }
  if ((read.lang !== undefined && mapped.lang === read.lang) || heldLanguageKey(read, mapped.lang)) delete result.lang
  const attrs = mapped.attrs === undefined ? undefined : ownAttributes(mapped.attrs, read)
  if (attrs === undefined) delete result.attrs
  else result.attrs = attrs
  return result
}

function ownAttributes(element: Attrs, { attrs: definition, lang }: DefinitionAttrs): Attrs | undefined {
  const own: Attrs = {}
  if (element.id !== undefined && element.id !== definition.id) own.id = element.id
  const classes = (element.classes ?? []).slice(uniqueClasses(definition.classes).length)
  if (classes.length > 0) own.classes = classes
  // C2-H-013: the language part of a definition hides its own `lang` key, so an equal key of the element is the reference's.
  const given = (definition.keyValues ?? []).filter(([name]) => lang === undefined || name.toLowerCase() !== 'lang')
  const keyValues = (element.keyValues ?? []).filter(([name, value]) =>
    !given.some(([key, keyValue]) => key.toLowerCase() === name.toLowerCase() && keyValue === value))
  if (keyValues.length > 0) own.keyValues = keyValues
  return Object.keys(own).length > 0 ? own : undefined
}

/** C2-H-141: the attributes the element held, the definition's first; a class both give is written once (C2-H-009). */
function merged(own: Attrs, definition: Attrs): Attrs | undefined {
  const names = new Set((own.keyValues ?? []).map(([name]) => name.toLowerCase()))
  const keyValues = [...(definition.keyValues ?? []).filter(([name]) => !names.has(name.toLowerCase())), ...own.keyValues ?? []]
  const classes = uniqueClasses([...definition.classes ?? [], ...own.classes ?? []])
  const id = own.id ?? definition.id
  const attrs: Attrs = {
    ...(id !== undefined ? { id } : {}), ...(classes.length > 0 ? { classes } : {}), ...(keyValues.length > 0 ? { keyValues } : {}),
  }
  return Object.keys(attrs).length > 0 ? attrs : undefined
}
