// C2-W-069: a mark in a bracket or a run that cannot pair asks for no braced emphasis.
import { describe, expect, it } from 'vitest'
import { format, parse, writeWithDiagnostics, type ExtensionDefinition } from '../src/index.ts'

const KEPT = [
  '/^[/]/', '*[*](u)*', '/[/]{.a}/', '*^[*]*', '/[/][]/\n\n[/]: u',
  '/a//--/', '/{/--/', '/a//.../', '*a**--*', '*{*--*',
]

describe('a mark that cannot pair with the emphasis around it', () => {
  it.each(KEPT)('keeps the bare form of %j', (source) => {
    expect(format(source)).toBe(`${source}\n`)
  })

  it('braces the pair around an extension that writes its fallback', () => {
    const box: ExtensionDefinition = { name: 'test.box', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'box' },
      transform: (claim) => claim.form !== 'inline' ? null : { type: 'inline_extension', name: 'test.box', version: '1',
        children: claim.children, fallback: claim.children, source: claim.source } }
    const tree = parse('*:box[*]*', { extensions: [box] })
    const strong = tree.children[0]?.type === 'paragraph' ? tree.children[0].children[0] : undefined
    const extension = strong?.type === 'strong' ? strong.children[0] : undefined
    if (extension?.type !== 'inline_extension') throw new Error('no extension')
    extension.source = { form: 'inline', name: 'box', body: 'old' }
    expect(writeWithDiagnostics(tree, { extensions: [box] }).source).toBe('{***}\n')
  })
})
