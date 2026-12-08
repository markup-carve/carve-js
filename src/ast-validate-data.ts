// The data of the tree document: payloads, resources, extension declarations, node data and its standard keys
// (C2-A-131, C2-A-132), and the bounds of each node.
import { isRecord, pointerKey } from './ast.ts'
import { utf8Length } from './positions.ts'
import {
  checkJson, closedObject, fail, type Fields, nonempty, positiveNumber, requireArray, requireString, validName, validSlotName, type Value,
  type Walk,
} from './ast-validate-values.ts'
import { RULES } from './ast-validate-schema.ts'

/** C2-A-122: a list of alternatives, each with a media type in `format` and the extension's own data in `value`. */
export function checkPayload(value: Value, path: string): void {
  requireArray(value, path).forEach((entry, index) => {
    const at = `${path}/${index}`
    if (!isRecord(entry)) fail(at, 'not a payload alternative')
    for (const name of Object.keys(entry)) {
      if (name !== 'format' && name !== 'value') fail(`${at}/${name}`, 'not a field of a payload alternative')
    }
    if (requireString(entry['format'], `${at}/format`) === '') fail(`${at}/format`, 'an empty media type')
    if (entry['value'] === null || entry['value'] === undefined) fail(`${at}/value`, 'a field without a value')
    checkJson(entry['value'], `${at}/value`)
  })
}

/** C2-A-131: every entry has an id, a media type and a digest, and no id occurs twice. */
export function checkResources(value: Value, path: string): void {
  const seen = new Set<string>()
  requireArray(value, path).forEach((entry, index) => {
    if (!isRecord(entry)) fail(`${path}/${index}`, 'not a resource')
    for (const name of Object.keys(entry)) {
      if (!['id', 'mediaType', 'digest', 'href', 'size'].includes(name)) fail(`${path}/${index}/${name}`, 'not a field of resource')
    }
    const id = requireString(entry['id'], `${path}/${index}/id`)
    requireString(entry['mediaType'], `${path}/${index}/mediaType`)
    const digest = requireString(entry['digest'], `${path}/${index}/digest`)
    if (entry['href'] !== undefined) requireString(entry['href'], `${path}/${index}/href`)
    if (entry['size'] !== undefined && (!Number.isInteger(entry['size']) || (entry['size'] as number) < 0)) {
      fail(`${path}/${index}/size`, 'not a non-negative byte count')
    }
    if (!/^sha256:[0-9a-f]{64}$/.test(digest)) fail(`${path}/${index}/digest`, 'not a sha256 digest')
    if (seen.has(id)) fail(`${path}/${index}/id`, 'a duplicate resource id', 'reader-check')
    seen.add(id)
  })
}

/** C2-A-017: a qualified name, a boolean `required` and an optional version. */
export function checkExtensions(value: Value, path: string, walk: Walk): void {
  const seen = new Set<string>()
  requireArray(value, path, 'invalid-extension').forEach((entry, index) => {
    if (!isRecord(entry)) fail(`${path}/${index}`, 'not an extension declaration', 'invalid-extension')
    for (const name of Object.keys(entry)) {
      if (!['name', 'required', 'version', 'slots'].includes(name)) fail(`${path}/${index}/${name}`, 'not a field of extension declaration',
        'invalid-extension')
    }
    const name = requireString(entry['name'], `${path}/${index}/name`, 'invalid-extension')
    if (!validName(name, true)) fail(`${path}/${index}/name`, 'not a qualified name', 'invalid-extension')
    if (typeof entry['required'] !== 'boolean') fail(`${path}/${index}/required`, 'not a boolean', 'invalid-extension')
    const version = requireString(entry['version'], `${path}/${index}/version`, 'invalid-extension')
    if (version === '') fail(`${path}/${index}/version`, 'an empty version', 'invalid-extension')
    const slots = requireArray(entry['slots'], `${path}/${index}/slots`, 'invalid-extension')
    const seenSlots = new Set<string>()
    slots.forEach((slot, at) => {
      if (typeof slot !== 'string' || !validSlotName(slot)) fail(`${path}/${index}/slots/${at}`, 'not a slot name', 'invalid-extension')
      if (seenSlots.has(slot)) fail(`${path}/${index}/slots/${at}`, 'duplicate slot name', 'invalid-extension')
      seenSlots.add(slot)
    })
    if (seen.has(name)) fail(`${path}/${index}/name`, 'a duplicate extension declaration', 'invalid-extension')
    checkStandardDeclaration(name, version, entry['required'], slots, path)
    seen.add(name)
    if (entry['required'] === true && walk.tree.registry.get(name)?.version !== version) {
      fail(`${path}/${index}`, 'an unknown required extension', 'unknown-required-extension')
    }
  })
}

function checkStandardDeclaration(name: string, version: string, required: Value, slots: readonly Value[], path: string): void {
  // C2-A-224: node identity is the core `id` field; the contract 2 namespace name is reserved in every version.
  if (name === 'carve.identity') fail(path, 'carve.identity is reserved; node identity is the core id field', 'invalid-extension')
  if (version === '1' && name === 'carve.range' &&
    (required !== false || slots.length !== 0)) fail(path, `${name} version 1 must be optional and have no slots`, 'invalid-extension')
}

export function checkData(value: Value, path: string, walk: Walk, node: Fields): void {
  checkObject(value, path)
  if (!isRecord(value)) return
  for (const name of Object.keys(value)) {
    if (!validName(name, true)) fail(`${path}/${pointerKey(name)}`, 'not a qualified data name', 'reader-check')
    if (!walk.tree.declarations.has(name)) fail(`${path}/${pointerKey(name)}`, 'an undeclared data name', 'reader-check')
    checkStandardData(name, value[name], `${path}/${pointerKey(name)}`, node, walk)
  }
}

const STYLE_DIRECT = ['namedStyle', 'alignment', 'indentPt', 'spacingBeforePt', 'spacingAfterPt',
  'pageBreakBefore', 'keepWithNext', 'language', 'direction']

function checkStyleDirect(value: Value, path: string, node: Fields): void {
  const fields = closedObject(value, path, STYLE_DIRECT)
  for (const [name, item] of Object.entries(fields)) {
    const at = `${path}/${name}`
    if (['namedStyle', 'language'].includes(name)) nonempty(item, at)
    else if (name === 'alignment' && !['start', 'center', 'end', 'justify'].includes(item as string)) fail(at, 'invalid alignment')
    else if (name === 'direction' && !['ltr', 'rtl'].includes(item as string)) fail(at, 'invalid direction')
    else if (name.endsWith('Pt')) positiveNumber(item, at, true)
    else if (['pageBreakBefore', 'keepWithNext'].includes(name) && typeof item !== 'boolean') fail(at, 'not a boolean')
    if ((name === 'language' && node['lang'] !== undefined) || (name === 'direction' && node['dir'] !== undefined)) {
      fail(at, 'the common field already holds this value', 'reader-check')
    }
  }
}

function checkStylePage(value: Value, path: string): void {
  const page = closedObject(value, path, ['widthPt', 'heightPt', 'marginsPt'], ['widthPt', 'heightPt', 'marginsPt'])
  positiveNumber(page['widthPt'], `${path}/widthPt`, false)
  positiveNumber(page['heightPt'], `${path}/heightPt`, false)
  const margins = closedObject(page['marginsPt'], `${path}/marginsPt`, ['top', 'right', 'bottom', 'left'],
    ['top', 'right', 'bottom', 'left'])
  for (const [name, amount] of Object.entries(margins)) positiveNumber(amount, `${path}/marginsPt/${name}`, true)
}

function checkStyle(value: Value, path: string, node: Fields): void {
  const style = closedObject(value, path, [...STYLE_DIRECT, 'namedStyles', 'page'])
  checkStyleDirect(Object.fromEntries(Object.entries(style).filter(([name]) => STYLE_DIRECT.includes(name))), path, node)
  if (node['type'] !== 'document' && (style['namedStyles'] !== undefined || style['page'] !== undefined)) {
    fail(path, 'named styles and page stand only on the root', 'reader-check')
  }
  if (style['namedStyles'] !== undefined) {
    if (!isRecord(style['namedStyles'])) fail(`${path}/namedStyles`, 'not an object')
    for (const [name, item] of Object.entries(style['namedStyles'])) {
      nonempty(name, `${path}/namedStyles`)
      checkStyleDirect(item, `${path}/namedStyles/${pointerKey(name)}`, {})
    }
  }
  if (style['page'] !== undefined) checkStylePage(style['page'], `${path}/page`)
}

function checkAnnotationData(value: Value, path: string, walk: Walk): void {
    const annotation = closedObject(value, path, ['ids'], ['ids'])
    const ids = requireArray(annotation['ids'], `${path}/ids`)
    const seen = new Set<string>()
    for (const [at, id] of ids.entries()) {
      const name = nonempty(id, `${path}/ids/${at}`)
      if (seen.has(name)) fail(`${path}/ids/${at}`, 'duplicate annotation id', 'invalid-annotations')
      if (walk.tree.annotationIds.has(name)) fail(`${path}/ids/${at}`, 'duplicate annotation id across tree', 'invalid-annotations')
      seen.add(name)
      walk.tree.annotationIds.set(name, path.slice(0, -'/data/carve.annotation'.length))
    }
}

function checkSourceData(value: Value, path: string): void {
  const source = closedObject(value, path, ['format', 'locator', 'importer'], ['format', 'locator', 'importer'])
  nonempty(source['format'], `${path}/format`)
  const locator = closedObject(source['locator'], `${path}/locator`, ['part', 'path', 'id'])
  if (Object.keys(locator).length === 0) fail(`${path}/locator`, 'empty locator')
  for (const [key, item] of Object.entries(locator)) nonempty(item, `${path}/locator/${key}`)
  const importer = closedObject(source['importer'], `${path}/importer`, ['name', 'version'], ['name', 'version'])
  for (const [key, item] of Object.entries(importer)) nonempty(item, `${path}/importer/${key}`)
}

function checkStandardData(name: string, value: Value, path: string, node: Fields, walk: Walk): void {
  if (name === 'carve.style') checkStyle(value, path, node)
  else if (name === 'carve.source') checkSourceData(value, path)
  else if (name === 'carve.annotation') checkAnnotationData(value, path, walk)
}

export function checkObject(value: Value, path: string): void {
  if (!isRecord(value)) fail(path, 'not an object')
  checkJson(value, path)
  const pending: [unknown, string][] = [[value, path]]
  const seen = new WeakSet<object>()
  while (pending.length > 0) {
    const [item, at] = pending.pop()!
    if (typeof item !== 'object' || item === null || seen.has(item)) continue
    seen.add(item)
    if (isRecord(item) && typeof item['type'] === 'string' && RULES.has(item['type'])) fail(at, 'a node in an opaque object')
    for (const [name, child] of Object.entries(item)) pending.push([child, `${at}/${pointerKey(name)}`])
  }
}

export function checkSource(value: Value, path: string): void {
  if (!isRecord(value)) fail(path, 'source is not an object')
  for (const name of Object.keys(value)) {
    if (!['form', 'name', 'body', 'title', 'groupLabel'].includes(name)) fail(`${path}/${name}`, 'unknown source field')
    requireString(value[name], `${path}/${name}`)
  }
  if (!['inline', 'leaf', 'div', 'fence'].includes(value['form'] as string)) fail(`${path}/form`, 'unknown source form')
  requireString(value['name'], `${path}/name`)
  const body = requireString(value['body'], `${path}/body`)
  if (utf8Length(body) > MAX_PAYLOAD_BYTES) fail(`${path}/body`, 'source body above 8 MiB')
}

// C2-A-132: the bounds on what a tree may carry besides its nodes.
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024
const MAX_RESOURCE_REFERENCES = 4096
export const MAX_FALLBACK_DEPTH = 32

/** The UTF-8 bytes of a payload that `checkPayload` accepted: a string value as it is, any other value as JSON. */
function payloadBytes(node: Fields): number {
  let bytes = 0
  for (const entry of (node['payload'] ?? []) as { value?: unknown }[]) {
    const value = entry.value
    if (value !== undefined) bytes += utf8Length(typeof value === 'string' ? value : JSON.stringify(value))
  }
  return bytes
}

/** C2-A-132: the bounds that one node shows, and its share of the bounds of the whole tree. */
export function checkNodeBounds(node: Fields, path: string, walk: Walk): void {
  if (node['payload'] !== undefined && payloadBytes(node) > MAX_PAYLOAD_BYTES) fail(`${path}/payload`, 'an extension payload above 8 MiB')
  const tree = walk.tree
  tree.resourceReferences += (node['resourceId'] === undefined ? 0 : 1) + ((node['resourceIds'] as unknown[] | undefined)?.length ?? 0)
  if (tree.resourceReferences > MAX_RESOURCE_REFERENCES) fail(path, 'more than 4096 resource references')
}
