// C2-A-229: contract 2 node identity in the `carve.identity` data namespace becomes the core `id` field.
import { pushReversed } from '../src/arrays.ts'
import { list, loss, object, string, type Fields, type MigrationState } from './shared.ts'

const NAME = 'carve.identity'
// Opaque values: a host record here is no node, whatever its shape.
const OPAQUE = new Set(['data', 'props', 'attrs', 'pos', 'segments', 'payload', 'resources', 'extensions'])

/** The version of the `carve.identity` declaration on the root or the envelope, if either declares it. */
function declaredVersion(document: Fields, envelope: Fields | undefined): string | undefined {
  for (const entry of [...list(document['extensions']), ...list(envelope?.['extensions'])]) {
    if (object(entry) && (entry['name'] === NAME || entry['id'] === NAME)) return string(entry['version'])
  }
  return undefined
}

function withoutDeclaration(holder: Fields): void {
  if (!Array.isArray(holder['extensions'])) return
  const kept = holder['extensions'].filter((entry) => !object(entry) || (entry['name'] !== NAME && entry['id'] !== NAME))
  if (kept.length > 0) holder['extensions'] = kept
  else delete holder['extensions']
}

class IdentityMove {
  private readonly version: string | undefined
  private readonly state: MigrationState

  constructor(version: string | undefined, state: MigrationState) {
    this.version = version
    this.state = state
  }

  /** The nodes of `root` in document order, without recursion: a chain of includes is deeper than the call stack. */
  nodes(root: Fields, base: string): void {
    const pending: [Fields, string][] = [[root, base]]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const [node, path] = next
      const isNode = typeof node['type'] === 'string'
      const data = node['data']
      if (isNode && object(data) && data[NAME] !== undefined) this.move(node, data, path)
      const below: [Fields, string][] = []
      for (const [key, value] of Object.entries(node)) {
        if (isNode && OPAQUE.has(key)) continue
        if (Array.isArray(value)) value.forEach((item, index) => { if (object(item)) below.push([item, `${path}/${key}/${index}`]) })
        else if (object(value)) below.push([value, `${path}/${key}`])
      }
      pushReversed(pending, below)
    }
  }

  private move(node: Fields, data: Fields, path: string): void {
    const value = data[NAME]
    const id = this.version === '1' && object(value) ? string(value['id']) : undefined
    const rest: Fields = { ...data }
    delete rest[NAME]
    if (id !== undefined && id !== '' && node['id'] === undefined) node['id'] = id
    else loss(this.state, `${path}/data/${NAME}`, 'contract 3 has no reading for this node identity value')
    if (Object.keys(rest).length > 0) node['data'] = rest
    else delete node['data']
  }
}

/**
 * Moves every `carve.identity` value of version 1 to the node's `id` and drops the declarations, in place; a value
 * under another version is dropped with a loss at its input path.
 */
export function moveIdentity(document: Fields, envelope: Fields | undefined, state: MigrationState): void {
  const version = declaredVersion(document, envelope)
  new IdentityMove(version, state).nodes(document, envelope === undefined ? '' : '/document')
  withoutDeclaration(document)
  if (envelope !== undefined) withoutDeclaration(envelope)
}
