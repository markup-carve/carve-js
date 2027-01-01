// Shared HTML reader predicates and attribute cleanup.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { type MappedAttrs, content, isBlank, isComment, isElement, isText, withoutKeys } from './html-dom.ts'
import { isBlockElement, treatment } from './html-elements.ts'

export function isPhrasing(node: Html.ChildNode): boolean {
  if (isText(node)) return true
  return isElement(node) && !isBlockElement(node) && !isDisplayImage(node)
}

/**
 * C2-M-065: a comment and a raw element stand among blocks on their own, or inside a run of inline content. A raw span
 * is inline content itself (C2-H-186).
 */
export function isRaw(node: Html.ChildNode): boolean {
  return isComment(node) || (isElement(node) && treatment(node) === 'raw')
}

function isDisplayImage(node: Html.Element): boolean {
  return node.tagName === 'img'
}

export function isImage(node: Html.ChildNode): boolean {
  return isElement(node) && isDisplayImage(node)
}

/**
 * Exception C2-M-013: the images of a run of only images, whitespace and comments, or undefined for any other run. An
 * `unwrap` element stands for its children and a `drop` element counts as nothing (C2-M-056), so a `<picture>` is its `<img>`.
 */
function runImages(nodes: Html.ChildNode[]): number | undefined {
  let images = 0
  for (const node of nodes) {
    if (isBlank(node) || isComment(node)) continue
    if (!isElement(node)) return undefined
    if (isDisplayImage(node)) images++
    else if (treatment(node) === 'unwrap') {
      const inner = runImages(content(node))
      if (inner === undefined) return undefined
      images += inner
    } else if (treatment(node) !== 'drop') return undefined
  }
  return images
}

export function isImageRun(nodes: Html.ChildNode[]): boolean {
  return (runImages(nodes) ?? 0) > 0
}

export function withoutStyle(mapped: MappedAttrs): MappedAttrs {
  const keyValues = mapped.attrs?.keyValues
  if (keyValues === undefined) return mapped
  const style = keyValues.find(([key]) => key === 'style')
  if (style === undefined) return mapped
  const rest = style[1] === 'list-style: none' ? undefined : style[1].startsWith('list-style: none; ') ? style[1].slice(18) : style[1]
  const next = keyValues.flatMap((entry): [string, string][] => entry !== style ? [entry] : rest === undefined ? [] : [['style', rest]])
  return withoutKeys({ ...mapped, attrs: { ...mapped.attrs, keyValues: next } }, [])
}

