// HTML definition list reading.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'

import type { Attrs, Block } from '../../src/index.ts'

import {
  attrs, CARRIERS, content, droppedAttribute, isBlank, isComment, isElement, report, type HtmlContext
} from './html-dom.ts'

import { inlineChildren } from './html-inline.ts'


import { append } from '../../src/append.ts'

type DefinitionEntry = Extract<Block, { type: 'definition_list' }>['children'][number]

interface DefinitionReaders {
  bodyBlocks(nodes: Html.ChildNode[], host: Html.ChildNode, context: HtmlContext): Block[]
  withContent(term: Extract<DefinitionEntry, { type: 'definition_term' }>, element: Html.Element,
    context: HtmlContext): DefinitionEntry[]
}

function reportDefinitionGroupAttributes(node: Html.Element, context: HtmlContext): void {
  for (const attribute of node.attrs) {
    if (!CARRIERS.has(attribute.name) && droppedAttribute(attribute.name, attribute.value) === undefined) {
      report(context, node, 'import-attribute-dropped', `Attribute ${attribute.name} of a description list group dropped`)
    }
  }
}

function appendDefinitionGroup(children: DefinitionEntry[], group: Html.Element, context: HtmlContext,
  readers: DefinitionReaders): void {
  if (group.attrs.length > 0) reportDefinitionGroupAttributes(group, context)
  append(children, definitionEntries(content(group), context, true, readers))
}

function definitionEntries(nodes: Html.ChildNode[], context: HtmlContext, inGroup: boolean,
  readers: DefinitionReaders): DefinitionEntry[] {
  const children: DefinitionEntry[] = []
  for (const child of nodes) {
    if (isElement(child) && child.nodeName === 'dt') {
      const term: DefinitionEntry = { type: 'definition_term', children: inlineChildren(child, context), ...attrs(context, child) }
      if (term.children.length === 0 && context.commentEmptyTerms === true) term.children.push({ type: 'comment', form: 'line', value: '' })
      children.push(...readers.withContent(term, child, context))
    } else if (isElement(child) && child.nodeName === 'dd') {
      children.push({ type: 'definition_description', children: readers.bodyBlocks(content(child), child, context),
        ...attrs(context, child) })
    } else if (isElement(child) && child.nodeName === 'div' && !inGroup) {
      // C2-M-036: the HTML Standard allows a div around a group of terms and descriptions.
      appendDefinitionGroup(children, child, context, readers)
    } else if (!isBlank(child) && !isComment(child)) {
      report(context, child, 'import-structure-repaired', 'Non-entry child of a description list dropped')
    }
  }
  return children
}

/** Locate the leading descriptions after the permitted div groups were flattened, for precise repair diagnostics. */
function leadingDescriptions(nodes: Html.ChildNode[], count: number, found: Html.Element[], inGroup = false): void {
  for (const child of nodes) {
    if (found.length === count) return
    if (!isElement(child)) continue
    if (child.nodeName === 'dd') found.push(child)
    else if (child.nodeName === 'div' && !inGroup) leadingDescriptions(content(child), count, found, true)
  }
}

function hasMappedAttrs(node: { attrs?: Attrs, lang?: string, dir?: string }): boolean {
  return node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined
}

function appendOrphan(blocks: Block[], entry: Extract<DefinitionEntry, { type: 'definition_description' }>): void {
  if (!hasMappedAttrs(entry)) {
    append(blocks, entry.children)
    return
  }
  blocks.push({ type: 'div', children: entry.children,
    ...(entry.attrs === undefined ? {} : { attrs: entry.attrs }),
    ...(entry.lang === undefined ? {} : { lang: entry.lang }),
    ...(entry.dir === undefined ? {} : { dir: entry.dir }) })
}

/** An orphan has no native description-list entry; its body precedes the remaining list as sibling blocks. */
function repairLeadingDescriptions(node: Html.Element, children: DefinitionEntry[], context: HtmlContext): Block[] {
  const firstTerm = children.findIndex(entry => entry.type === 'definition_term')
  const count = firstTerm < 0 ? children.length : firstTerm
  const origins: Html.Element[] = []
  leadingDescriptions(content(node), count, origins)
  const blocks: Block[] = []
  for (let index = 0; index < count; index++) {
    const entry = children[index]!
    report(context, origins[index] ?? node, 'import-structure-repaired', 'Leading description without a term unwrapped')
    if (entry.type === 'definition_description') appendOrphan(blocks, entry)
  }
  const mapped = attrs(context, node)
  if (firstTerm >= 0) blocks.push({ type: 'definition_list', children: children.slice(firstTerm) })
  return hasMappedAttrs(mapped) ? [{ type: 'div', children: blocks, ...mapped }] : blocks
}

/** C2-M-036, C2-M-070: a description list with no entry is dropped and reported. */
export function definitionList(node: Html.Element, context: HtmlContext, readers: DefinitionReaders): Block[] {
  const children = definitionEntries(content(node), context, false, readers)
  if (children.length === 0) {
    report(context, node, 'import-structure-repaired', 'Description list with no entry dropped')
    return []
  }
  if (children[0]?.type === 'definition_description') return repairLeadingDescriptions(node, children, context)
  return [{ type: 'definition_list', children, ...attrs(context, node) }]
}
