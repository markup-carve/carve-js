import type { ExtensionClaim, ExtensionDefinition, ExtensionRenderer } from '../../src/index.ts'
import { attrValue, authorAttrs } from '../common/attrs.ts'
import { sanitizeSvg, type SanitizeSvgOptions } from './svg-sanitize.ts'
import { bareFallback } from '../../src/extensions/standard/fenced-render.ts'

export interface ImgFenceOptions extends SanitizeSvgOptions {
  allowInline?: boolean
}

function transform(claim: ExtensionClaim) {
  if (claim.form !== 'fence') return null
  return { type: 'block_extension' as const, name: `carve.imgFence.${claim.name}`, version: '1', children: [],
    props: { language: claim.name }, payload: [{ format: 'image/svg+xml', value: claim.value }],
    fallback: [bareFallback(claim.node)] }
}

function definition(name: 'img' | 'image'): ExtensionDefinition {
  return { name: `carve.imgFence.${name}`, version: '1', matcher: { form: 'fence', name }, props: { language: 'string' },
    slots: {}, children: 'none', transform }
}

type ExtensionNode = Parameters<NonNullable<ExtensionRenderer['render']>>[0]
type ExtensionHost = Parameters<NonNullable<ExtensionRenderer['render']>>[1]
const STRUCTURAL = new Set(['src', 'alt'])

export const imgFenceExtensions: readonly ExtensionDefinition[] = [definition('img'), definition('image')]

function mergeRoot(svg: string, attrs: string): string {
  if (attrs === '') return svg
  const names = [...attrs.matchAll(/\s([a-z_:][\w:.-]*)\s*=/gi)].map((match) => match[1]?.toLowerCase() ?? '')
  return svg.replace(/^<svg((?:"[^"]*"|'[^']*'|[^>])*?)(\/?)>/i, (_whole, root: string, slash: string) => {
    let cleaned = root
    for (const name of names) {
      const safeName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      cleaned = cleaned.replace(new RegExp(`\\s${safeName}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'i'), '')
    }
    return `<svg${attrs}${cleaned}${slash}>`
  })
}

// C2-X-059: the other authored attributes pass the core writer; the structural `src` and `alt` replace authored keys (C2-H-013).
function imageAttrs(node: ExtensionNode, host: ExtensionHost): string {
  const keyValues = node.attrs?.keyValues
  if (keyValues === undefined) return host.attributes(node, { element: 'img' })
  const kept = keyValues.filter(([key]) => !STRUCTURAL.has(key.toLowerCase()))
  return host.attributes(kept.length === keyValues.length ? node : { ...node, attrs: { ...node.attrs, keyValues: kept } },
    { element: 'img' })
}

function failure(node: ExtensionNode, host: ExtensionHost, reportFailure: boolean, message: string): string {
  if (reportFailure) throw new Error(message)
  return host.blocks(node.fallback ?? [])
}

export function createImgFence(options: ImgFenceOptions = {}, reportFailure = false): {
  extensions: readonly ExtensionDefinition[], renderers: Record<string, ExtensionRenderer>
} {
  const renderImage: NonNullable<ExtensionRenderer['render']> = (node, host) => {
    const value = node.payload?.[0]?.value
    const source = typeof value === 'string' ? value : ''
    const sanitized = sanitizeSvg(source, { ...options, urlPolicy: host.urlPolicy })
    if (!sanitized.ok) return failure(node, host, reportFailure, 'the SVG is not a single well-formed safe image')
    if (options.allowInline === true && attrValue(node.attrs, 'inline') !== undefined) {
      // Inline SVG is an opt-in host renderer output. Its references must keep the IDs in its sanitized payload.
      const attrs = authorAttrs(node.attrs, host, ['inline', 'alt', 'sandbox', 'src', 'srcset'], undefined, false)
      const merged = sanitizeSvg(mergeRoot(sanitized.svg, attrs), { ...options, urlPolicy: host.urlPolicy })
      if (!merged.ok) return failure(node, host, reportFailure, 'the SVG attributes cannot be sanitized')
      return merged.svg
    }
    const src = `data:image/svg+xml,${encodeURIComponent(sanitized.svg)}`
    if (src.length > 8 * 1024 * 1024) return failure(node, host, reportFailure, 'the sanitized SVG URL is above 8 MiB')
    // C2-X-060: this sink alone admits its own sanitized SVG URL; authored data URLs stay under C2-H-159.
    const alt = attrValue(node.attrs, 'alt') ?? ''
    return `<img src="${host.escapeAttribute(src)}" alt="${host.escapeAttribute(alt)}"${imageAttrs(node, host)}>`
  }
  const renderer: ExtensionRenderer = { version: '1', render: renderImage, buildTime: renderImage }
  return { extensions: imgFenceExtensions,
    renderers: { 'carve.imgFence.img': renderer, 'carve.imgFence.image': renderer } }
}

export const imgFenceRenderers = createImgFence().renderers

/** The standard img and image fence registrations, with their trusted renderer. */
export const imgFence = () => createImgFence({}, true)
