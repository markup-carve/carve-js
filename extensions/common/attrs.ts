import { isUrlAllowed, keyValue } from '../../src/html-attributes.ts'
import { DROPPED_NAMES, URL_LIST_ATTRIBUTES } from '../../src/render-tables.ts'
import type { Attrs, ExtensionRenderHost } from '../../src/index.ts'
import { styleIsDangerous } from '../blocks/svg-sanitize.ts'

const SAFE_NAME = /^[a-z_:][\w:.-]*$/i
const URL_NAMES = new Set(['href', 'src', 'poster', 'xlink:href'])

export function attrValue(attrs: Attrs | undefined, name: string): string | undefined {
  return attrs?.keyValues?.find(([key]) => key.toLowerCase() === name)?.[1]
}

export function authorAttrs(attrs: Attrs | undefined, host: ExtensionRenderHost, consumed: readonly string[] = [],
  element?: string): string {
  if (attrs === undefined) return ''
  let result = ''
  if (attrs.id !== undefined) result += ` id="${attribute(host, 'id', attrs.id, element)}"`
  // C2-H-012: a repeated class is written once, at its first place.
  if (attrs.classes?.length) result += ` class="${host.escapeAttribute(uniqueClasses(attrs.classes).join(' '))}"`
  for (const [name, value] of attrs.keyValues ?? []) {
    result += safePair(name, value, host, consumed, element)
  }
  return result
}

function uniqueClasses(classes: readonly string[]): readonly string[] {
  return classes.length === 1 ? classes : [...new Set(classes)]
}

function attribute(host: ExtensionRenderHost, name: string, value: string, element?: string): string {
  return element === undefined ? host.escapeAttribute(value) : host.attribute(name, value, element)
}

function safePair(name: string, value: string, host: ExtensionRenderHost, consumed: readonly string[], element?: string): string {
  const lower = name.toLowerCase()
  if (!SAFE_NAME.test(name) || lower.startsWith('on') || DROPPED_NAMES.includes(lower) || consumed.includes(lower)) return ''
  if (URL_NAMES.has(lower) && !isUrlAllowed(value, host.urlPolicy)) return ` ${name}=""`
  if (URL_LIST_ATTRIBUTES.has(lower) && !urlListAllowed(value, URL_LIST_ATTRIBUTES.get(lower) === true, host)) return ` ${name}=""`
  if (lower === 'style' && styleIsDangerous(value)) return ` ${name}=""`
  // C2-H-161: an authored value passes the filter of the core renderer, whatever the key.
  return ` ${name}="${attribute(host, name, keyValue(lower, value), element)}"`
}

// C2-H-161: every token of a URL list attribute passes the URL policy, or the whole value is written empty.
function urlListAllowed(value: string, commas: boolean, host: ExtensionRenderHost): boolean {
  return value.split(commas ? /[\s,]+/ : /\s+/).every((token) => token === '' || isUrlAllowed(token, host.urlPolicy))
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
