// C2-H-187, C2-H-217, C2-H-227: read template text with the ordinary Carve block reader.
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { parseTree, type AbbreviationDefNode, type FrontmatterNode, type SnippetDefinitionNode } from '../../src/index.ts'
import { snippetScope } from './html-snippets.ts'
import { CARRIERS, content, ignoredCarrier, isElement, isText, type HtmlContext } from './html-dom.ts'
import { isFootnoteSection } from './html-notes.ts'

function isTemplate(node: Html.Element): node is Html.Template {
  return node.tagName === 'template' && 'content' in node
}

export type TemplateBlock = AbbreviationDefNode | FrontmatterNode | SnippetDefinitionNode

const TEMPLATES = {
  'data-carve-abbreviations': 'abbreviation_def',
  'data-carve-frontmatter': 'frontmatter',
  'data-carve-snippets': 'snippet_definition',
} as const

type Carrier = keyof typeof TEMPLATES

/** The blocks of `type` a template text holds, or undefined where it holds anything else. */
function templateChildren(text: string, type: TemplateBlock['type']): TemplateBlock[] | undefined {
  const children = parseTree(text, { positions: false }).document.children
  return children.length > 0 && children.every((child): child is TemplateBlock => child.type === type) ? children : undefined
}

function isCarrier(name: string): name is Carrier {
  return Object.hasOwn(TEMPLATES, name)
}

/** The blocks of one template, read from its content fragment, or undefined with a diagnostic. */
function read(node: Html.Template, context: HtmlContext, carrier: Carrier): TemplateBlock[] | undefined {
  const nodes = node.content.childNodes
  if (!nodes.every(isText)) {
    ignoredCarrier(context, node, carrier, 'the template holds markup')
    return undefined
  }
  const type = TEMPLATES[carrier]
  const found = templateChildren(nodes.map(child => child.value).join(''), type)
  if (found === undefined) ignoredCarrier(context, node, carrier, 'the template does not hold only the required blocks')
  else if (carrier === 'data-carve-snippets') snippetScope(node, context)
  return found
}

function collectTemplate(node: Html.Template, context: HtmlContext): void {
  const names = node.attrs.map(entry => entry.name).filter(isCarrier)
  const carrier = names[0]
  if (carrier === undefined) return
  if (names.length > 1) {
    for (const name of names) ignoredCarrier(context, node, name, 'the template has conflicting carriers')
    context.templates.set(node, [])
    return
  }
  if (carrier === 'data-carve-frontmatter') {
    for (const { name } of node.attrs) {
      if (name !== carrier && CARRIERS.has(name)) ignoredCarrier(context, node, name, 'not read on a frontmatter template')
    }
  }
  const found = read(node, context, carrier) ?? []
  context.templates.set(node, found)
  for (const definition of found) {
    if (definition.type === 'abbreviation_def' && !context.abbreviations.has(definition.key)) {
      context.abbreviations.set(definition.key, definition)
    }
  }
}

/**
 * Reads every template that stands where a render writes one: among the children of the document, or of a
 * section it opened at a heading. A template anywhere else is not a carrier.
 */
export function collectTemplates(nodes: Html.ChildNode[], context: HtmlContext,
  opensSection: (node: Html.Element) => boolean): void {
  for (const node of nodes) {
    if (!isElement(node)) continue
    if (isTemplate(node)) collectTemplate(node, context)
    else if (['html', 'body'].includes(node.tagName) ||
      (node.tagName === 'section' && !isFootnoteSection(node) && opensSection(node))) {
      collectTemplates(content(node), context, opensSection)
    }
  }
}
