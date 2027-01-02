import { describe, expect, it } from 'vitest'
import { decodeTree, encodeTree, render, type DocumentNode, type LinkNode, type Options } from '../public/index.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { visitTree } from '../src/extensions/navigation/common.ts'
import { headingNumbers, headingPermalinks, headingReference } from '../public/extensions.ts'

const SOURCE = '= A\n\n[A][] [A] [x][A] </#A>\n'

const TRANSFORMS = [['headingNumbers', headingNumbers().extensions[0]!], ['headingPermalinks', headingPermalinks().extensions[0]!]] as const
const html = (extensions: ExtensionDefinition[], options: Options = {}) =>
  render(SOURCE, { ...options, extensions: [...extensions, headingReference().extensions[0]!] })
const host = (transform: (view: DocumentNode) => DocumentNode): ExtensionDefinition =>
  ({ name: 'ex.host', version: '1', props: {}, slots: {}, children: 'none', documentTransform: { transform } })
const reread = host((view) => decodeTree(encodeTree(view)))

describe('the marks of frozen heading references (C2-H-083, C2-H-177)', () => {
  it.each(TRANSFORMS)('survive a host transform that rereads the view as tree JSON (C2-A-044): %s', (_name, extension) => {
    expect(html([extension, reread])).toBe(html([extension]))
    expect(html([extension, reread])).toContain('class="heading-ref"')
    const comment = render(SOURCE, { profile: 'comment', extensions: [extension, reread] })
    expect(comment).toBe(render(SOURCE, { profile: 'comment', extensions: [extension] }))
    expect(comment).toContain('[A][] [A] [x][A] &lt;/#A&gt;')
  })

  it('are read where the tree declares another version of the extension', () => {
    const declaring = host((view) => {
      view.extensions = [{ name: 'carve.headingNumbers', version: '2', required: false, slots: [] }]
      return view
    })
    const numbers = TRANSFORMS[0][1]
    expect(html([declaring, numbers])).toBe(html([numbers]))
    expect(render(SOURCE, { profile: 'comment', extensions: [declaring, numbers] })).toContain('[A][] [A] [x][A] &lt;/#A&gt;')
  })

  it('take the place of a mark that the link already holds', () => {
    const marking = host((view) => {
      visitTree(view, (node) => { if (node.type === 'link') node.data = { 'carve.headingNumbers': 'heading-xref\x1fB', 'ex.host': 1 } }, false)
      return view
    })
    const permalinks = TRANSFORMS[1][1]
    expect(html([marking, permalinks])).toBe(html([permalinks]))
    expect(render(SOURCE, { profile: 'comment', extensions: [marking, permalinks] })).toContain('[A][] [A] [x][A] &lt;/#A&gt;')
  })

  it.each([
    ['an unknown form', 'carve.headingNumbers', 'heading-reference\x1fzA'],
    ['another owner', 'ex.host', 'heading-reference\x1ffA'],
  ])('are not read from data of %s', (_name, owner, mark) => {
    const marked = host((view) => {
      view.extensions = [...view.extensions ?? [], { name: owner, version: '1', required: false, slots: [] }]
      const link: LinkNode = { type: 'link', href: '#A', children: [{ type: 'text', value: 'own' }], data: { [owner]: mark } }
      visitTree(view, (node) => { if (node.type === 'paragraph') node.children.push(link) }, false)
      return view
    })
    expect(html([marked])).toContain('<a href="#A">own</a>')
  })
})
