// Shared HTML construct names and heading readers.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import type { Inline } from '../../src/index.ts'
import { attr, content, isBlank, isElement, plain, type HtmlContext } from './html-dom.ts'
import { inlineChildren } from './html-inline.ts'

export const ADMONITION_KINDS = ['note', 'tip', 'warning', 'danger', 'info', 'success', 'example', 'quote'] as const
export const DIRECTIVE_KINDS = ['bibliography', 'footnotes', 'glossary', 'index', 'references', 'toc'] as const

export function isKind<T extends string>(kinds: readonly T[], value: string | undefined): value is T {
  return kinds.some(kind => kind === value)
}

/** C2-H-154: `<p class="admonition-title">` and `<p class="div-label">` lead the body of a div or admonition. */
export function titled(node: Html.Element, context: HtmlContext): { title?: Inline[], groupLabel?: string, rest: Html.ChildNode[] } {
  const { title, label, rest } = titleNodes(node)
  return { ...(title ? { title: inlineChildren(title, context) } : {}),
    ...(label ? { groupLabel: plain(label).replace(/[ \t]*(?:\r\n?|\n)[ \t]*/gu, ' ')
      .replace(/ {2,}/gu, ' ').replace(/^ +| +$/gu, '') } : {}),
    rest }
}

/** The paragraphs that `titled` reads, and the nodes behind them. */
export function titleNodes(node: Html.Element): { title?: Html.Element, label?: Html.Element, rest: Html.ChildNode[] } {
  const nodes = content(node)
  let index = 0
  const next = (name: string): Html.Element | undefined => {
    while (index < nodes.length && isBlank(nodes[index] ?? nodes[0]!)) index++
    const candidate = nodes[index]
    if (candidate === undefined || !isElement(candidate) || candidate.tagName !== 'p' || attr(candidate, 'class') !== name) return undefined
    index++
    return candidate
  }
  const title = next('admonition-title')
  const label = next('div-label')
  return { ...(title ? { title } : {}), ...(label ? { label } : {}), rest: nodes.slice(index) }
}
