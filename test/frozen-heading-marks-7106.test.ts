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

  it.each([
    ['an unknown form', 'carve.headingNumbers', '1', 'heading-reference\x1fzA'],
    ['another version', 'carve.headingNumbers', '2', 'heading-reference\x1ffA'],
    ['another owner', 'ex.host', '1', 'heading-reference\x1ffA'],
  ])('are not read from data of %s', (_name, owner, version, mark) => {
    const marked = host((view) => {
      view.extensions = [...view.extensions ?? [], { name: owner, version, required: false, slots: [] }]
      const link: LinkNode = { type: 'link', href: '#A', children: [{ type: 'text', value: 'own' }], data: { [owner]: mark } }
      visitTree(view, (node) => { if (node.type === 'paragraph') node.children.push(link) }, false)
      return view
    })
    expect(html([marked])).toContain('<a href="#A">own</a>')
  })
})
