import { CARRIERS } from '../../src/carrier-names.ts'
import { keyValue } from '../../src/html-attributes.ts'
import { restyled } from '../../src/extensions/restyled.ts'
import type { Attrs, ExtensionRenderHost, Node } from '../../src/index.ts'
import type { OutputAttribute } from '../../src/extensions/output.ts'
import { styleIsDangerous } from '../blocks/svg-sanitize.ts'

// C2-X-084: an output attribute name; an authored key that is none is not written.
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_.:-]*$/

export function attrValue(attrs: Attrs | undefined, name: string): string | undefined {
  return attrs?.keyValues?.find(([key]) => key.toLowerCase() === name)?.[1]
}

/**
 * The authored attributes of `attrs` and the language and direction of its block (C2-H-009) as output pairs. Names that
 * are no HTML attribute names, that are reserved (C2-H-116) or that `consumed` lists are left out, and every value passes
 * the filter of C2-H-161; the host applies its own filters and the `idPrefix` mapping.
 */
export function attributeOutput(attrs: Attrs | undefined, consumed: readonly string[],
  { lang, dir }: Pick<Node, 'lang' | 'dir'>): OutputAttribute[] {
  if (attrs === undefined && lang === undefined && dir === undefined) return []
  const pairs: OutputAttribute[] = []
  const used = new Set<string>()
  const add = (name: string, value: string): void => {
    const lower = name.toLowerCase()
    if (!SAFE_NAME.test(name) || CARRIERS.has(lower) || used.has(lower) || consumed.includes(lower)) return
    used.add(lower)
    pairs.push([name, keyValue(lower, value)])
  }
  if (attrs?.id !== undefined) add('id', attrs.id)
  // C2-H-012: a repeated class is written once, at its first place.
  if (attrs?.classes?.length) add('class', [...new Set(attrs.classes)].join(' '))
  if (lang !== undefined) add('lang', lang)
  if (dir !== undefined) add('dir', dir)
  for (const [name, value] of attrs?.keyValues ?? []) add(name, value)
  return pairs
}

/** C2-H-116: the host reports each reserved name on `node` that `attributeOutput` leaves out. */
export function reportReserved(node: Node, host: ExtensionRenderHost): void {
  const keyValues = node.attrs?.keyValues?.filter(([key]) => CARRIERS.has(key.toLowerCase())) ?? []
  if (keyValues.length > 0) host.attributes(restyled(node, { keyValues }))
}

/** `attributeOutput` for the element of `node`, with a report for each reserved name it carries. */
export function authorAttrs(attrs: Attrs | undefined, consumed: readonly string[], node: Node,
  host: ExtensionRenderHost): OutputAttribute[] {
  reportReserved(node, host)
  return attributeOutput(attrs, consumed, node)
}

/** C2-H-009: generated declarations join the authored `style` at its place, or follow the authored keys as a new one. */
export function withStyle(attrs: Attrs | undefined, declarations: string): Attrs | undefined {
  if (declarations === '') return attrs
  const keyValues = attrs?.keyValues ?? []
  const at = keyValues.findIndex(([key]) => key.toLowerCase() === 'style')
  if (at < 0) return { ...(attrs ?? {}), keyValues: [...keyValues, ['style', declarations]] }
  const [key, value] = keyValues[at]!
  const authored = styleIsDangerous(value) ? '' : value.replace(/[ ;]+$/, '')
  const merged: [string, string] = [key, authored === '' ? declarations : `${authored}; ${declarations}`]
  return { ...attrs, keyValues: keyValues.map((pair, index) => index === at ? merged : pair) }
}

export function withClass(attrs: Attrs | undefined, base: string): Attrs {
  return { ...(attrs ?? {}), classes: [base, ...(attrs?.classes ?? [])] }
}
