import type { ExtensionBundle } from '../../src/extensions/standard/bundle.ts'
import type { ExtensionClaim, ExtensionDefinition, ExtensionRenderer, RenderFunction } from '../../src/index.ts'
import { nodeFallback } from '../../src/extensions/node-fallback.ts'
import { element, type OutputAttribute, type OutputNode, raw } from '../../src/extensions/output.ts'
import { escapeAttribute } from '../../src/html-attributes.ts'
import { admitSvgDataSource } from '../../src/html-extension-output.ts'
import { attrValue, attributeOutput, reportReserved } from '../common/attrs.ts'
import { sanitizeSvg, type SanitizeSvgOptions } from './svg-sanitize.ts'
import { bareFallback } from '../../src/extensions/standard/fenced-render.ts'
import { restyled } from '../../src/extensions/restyled.ts'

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

// Each match takes a whole attribute, so the text of a quoted value is never read as a name.
const ROOT_ATTRIBUTE = /\s+([^\s=>/"']+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g

/**
 * The authored attributes merged into the root of an inline SVG, in place of its own of the same names and of `dropped`.
 * `last` goes behind its own attributes.
 */
function mergeRoot(svg: string, attrs: readonly OutputAttribute[], dropped: readonly string[] = [],
  last: readonly OutputAttribute[] = []): string {
  if (attrs.length === 0 && dropped.length === 0 && last.length === 0) return svg
  const names = new Set([...dropped, ...[...attrs, ...last].map(([name]) => name.toLowerCase())])
  return svg.replace(/^<svg((?:"[^"]*"|'[^']*'|[^>])*?)(\/?)>/i, (_whole, root: string, slash: string) => {
    const kept = root.replace(ROOT_ATTRIBUTE, (attribute, name: string) => names.has(name.toLowerCase()) ? '' : attribute)
    return `<svg${attributeText(attrs)}${kept}${attributeText(last)}${slash}>`
  })
}

// C2-X-059: the other authored attributes pass the core writer; the structural `src` and `alt` replace authored keys (C2-H-013).
function imageAttrs(node: ExtensionNode, host: ExtensionHost): OutputAttribute[] {
  const keyValues = node.attrs?.keyValues
  if (keyValues === undefined) return host.attributes(node, { block: !host.captioned })
  const kept = keyValues.filter(([key]) => !STRUCTURAL.has(key.toLowerCase()))
  return host.attributes(kept.length === keyValues.length ? node : restyled(node, { ...node.attrs, keyValues: kept }),
    { block: !host.captioned })
}

/** The attributes of the root that would hide or outrank the name `alt` gives. */
const NAMING = ['role', 'aria-label', 'aria-labelledby', 'aria-hidden']

/** C2-X-090: the authored `alt` names an inline SVG, unless the fence sets its own `role` or `aria-label`. */
function altAttrs(alt: string, authored: readonly OutputAttribute[]): OutputAttribute[] {
  if (alt === '') return []
  const own = (name: string): string | true | undefined => authored.find(([key]) => key.toLowerCase() === name)?.[1]
  const role: OutputAttribute[] = own('role') === undefined ? [['role', 'img']] : []
  return [...role, ['aria-label', own('aria-label') || alt]]
}

function failure(node: ExtensionNode, host: ExtensionHost, reportFailure: boolean, message: string): OutputNode {
  if (reportFailure) throw new Error(message)
  return nodeFallback(node, host)
}

function attributeText(pairs: readonly OutputAttribute[]): string {
  return pairs.map(([name, value]) => value === true ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`).join('')
}

export function createImgFence(options: ImgFenceOptions = {}, reportFailure = false): ExtensionBundle {
  const renderImage: RenderFunction = (node, host) => {
    const value = node.payload?.[0]?.value
    const source = typeof value === 'string' ? value : ''
    const sanitized = sanitizeSvg(source, { ...options, urlPolicy: host.urlPolicy })
    const alt = attrValue(node.attrs, 'alt') ?? ''
    if (!sanitized.ok) return failure(node, host, reportFailure, 'the SVG is not a single well-formed safe image')
    if (options.allowInline === true && attrValue(node.attrs, 'inline') !== undefined) {
      // Inline SVG is an opt-in host renderer output (C2-X-086, C2-X-090). Its references keep the ids of its sanitized payload.
      const authored = attributeOutput(node.attrs, ['inline', 'alt', 'sandbox', 'src', 'srcset'], node)
      const merged = sanitizeSvg(mergeRoot(sanitized.svg, authored, alt === '' ? [] : NAMING), { ...options, urlPolicy: host.urlPolicy })
      if (!merged.ok) return failure(node, host, reportFailure, 'the SVG attributes cannot be sanitized')
      reportReserved(node, host)
      // The sanitizer removes `lang` and `dir` and reads a label such as `Data: sales` as a URL, so they go on its result.
      const direction = authored.filter(([name]) => name === 'lang' || name === 'dir')
      const line = host.attributes(node, { block: !host.captioned, bare: true })
      return raw(mergeRoot(merged.svg, [...direction, ...altAttrs(alt, authored)], [], line))
    }
    const src = `data:image/svg+xml,${encodeURIComponent(sanitized.svg)}`
    if (src.length > 8 * 1024 * 1024) return failure(node, host, reportFailure, 'the sanitized SVG URL is above 8 MiB')
    // C2-X-060: this sink alone admits its own sanitized SVG URL; authored data URLs stay under C2-H-159.
    return element('img', [['src', src], ['alt', alt], ...imageAttrs(node, host)])
  }
  const renderer = admitSvgDataSource({ version: '1', render: renderImage, buildTime: renderImage,
    ...(options.allowInline === true ? { trustedRaw: true } : {}) })
  return { extensions: imgFenceExtensions,
    renderers: { 'carve.imgFence.img': renderer, 'carve.imgFence.image': renderer } }
}

export const imgFenceRenderers = createImgFence().renderers

/** The standard img and image fence registrations, with their trusted renderer. */
export const imgFence = (options: ImgFenceOptions = {}): ExtensionBundle => createImgFence(options, true)
