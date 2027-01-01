// Refused links between other text under the comment profile, for the everyday and the stress run.
import type { DocumentNode } from '../../src/ast.ts'
import { toMarkdown } from '../../public/export.ts'
import { importDocument } from '../../import/src/index.ts'

export type Tree = { type: string, children?: Tree[], [field: string]: unknown }

export const text = (value: string): Tree => ({ type: 'text', value })
export const mail = (address: string): Tree => ({ type: 'autolink', href: `mailto:${address}`, text: address })
export const link = (label: string): Tree => ({ type: 'link', href: 'javascript:1', children: [text(label)] })

export const markdown = (children: Tree[]): string => toMarkdown(
  { type: 'document', astVersion: '3.0', extensions: [], children: [{ type: 'paragraph', children }] } as unknown as DocumentNode,
  { profile: 'comment', urlPolicy: { deny: ['mailto', 'javascript'] } }).output

export const linked = (tree: Tree): boolean => tree.type === 'link' || tree.type === 'autolink' || (tree.children ?? []).some(linked)

const shown = (tree: Tree): string => tree.type === 'text' ? String(tree['value'])
  : tree.type === 'autolink' ? String(tree['text']) : (tree.children ?? []).map(shown).join('')

export const surroundings: [string, (inner: Tree[]) => Tree[]][] = [
  ['a paragraph', (inner) => inner],
  ['a strong', (inner) => [{ type: 'strong', children: inner }]],
  ['a span between underscores', (inner) => [text('_'), { type: 'span', attrs: { classes: ['s'] }, children: inner }, text('b_')]],
  ['an emphasis between underscores', (inner) => [text('_'), { type: 'emphasis', children: inner }, text('_')]],
]

/** The Markdown of each refused link between two of `sides` that reads back with a link or as other text. */
export function misreadLinks(sides: readonly string[], around: (inner: Tree[]) => Tree[]): string[] {
  const labels = [mail('name@example.org'), mail('_n@e_x.org'), link('www'), link('www.e.org'), link('http'), link('n@e'), link('_b')]
  return labels.flatMap((label) => sides.flatMap((front) => sides.flatMap((back) => ['', '_'].flatMap((end) => {
    const children = around([text(front), label, text(back), text(end)].filter((node) => node['value'] !== ''))
    const written = markdown(children)
    const read = importDocument(written, { from: 'gfm' }).tree as unknown as Tree
    return linked(read) || shown(read) !== children.map(shown).join('') ? [written] : []
  }))))
}
