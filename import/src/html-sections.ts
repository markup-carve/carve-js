// C2-M-026: the headings of an import, and the section a render opens at one.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { htmlInteger } from './html-budget.ts'
import { attr, content, elements, isBlank } from './html-dom.ts'

export function headingLevel(node: Html.Element): number | undefined {
  if (/^h[1-6]$/u.test(node.tagName)) return Number(node.tagName[1])
  if (node.tagName !== 'div' || attr(node, 'role') !== 'heading') return undefined
  const level = htmlInteger(attr(node, 'aria-level'))
  return level !== undefined && level > 6 ? level : undefined
}

/** The heading a section opens at, so it reads back as the heading and its blocks; undefined when it opens at none. */
export function sectionHeading(node: Html.Element): { first: Html.Element, level: number } | undefined {
  const first = elements(node)[0]
  const level = first === undefined ? undefined : headingLevel(first)
  if (first === undefined || level === undefined) return undefined
  return content(node).slice(0, content(node).indexOf(first)).every(isBlank) ? { first, level } : undefined
}
