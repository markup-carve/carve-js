import { describe, expect, it } from 'vitest'
import { detailsExtension } from '../src/extensions/standard/details.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { parseWithDiagnostics } from '../src/api.ts'
import { lint, prepareLint } from '../lint/lint.ts'

const options = { extensions: [detailsExtension] }

describe('lint inside a claimed div', () => {
  it('reads the claimed body once, including its source spelling', () => {
    const source = '::: details\na ![alt][k]\n:::\n'
    const expected = lint(source, options)
    expect(expected).toHaveLength(1)
    expect(expected[0]?.code).toBe('unresolved-reference-link')
    expect(expected[0]?.path).toBe('/children/0/slots/body/0/children/1')
    expect(expected[0]?.message).toContain('Reference image [alt][k]')
    expect(lint(prepareLint(source, options))).toEqual(expected)
    expect(lint('::: details\n- a\n\n  :: t\n  : d\n:::\n', options)).toEqual([])
  })

  it('still lints a fallback when it is the only view of the body', () => {
    const fallbackOnly: ExtensionDefinition = { name: 'host.fallback', version: '1',
      matcher: { form: 'div', name: 'fallback' }, props: {}, slots: {}, children: 'none',
      transform: (claim) => claim.form === 'div' ? { type: 'block_extension', name: 'host.fallback', version: '1',
        children: [], fallback: claim.node.children, ...(claim.node.pos === undefined ? {} : { pos: claim.node.pos }) } : null }
    expect(lint('::: fallback\na ![alt][missing]\n:::\n', { extensions: [fallbackOnly] })
      .map((finding) => finding.code)).toEqual(['unresolved-reference-link'])
  })

  it('keeps fallback block facts when an inline slot shares its span', () => {
    const inlineOnly: ExtensionDefinition = { name: 'host.inline', version: '1',
      matcher: { form: 'div', name: 'inline' }, props: {}, slots: { body: { kind: 'inline' } }, children: 'none',
      transform: (claim) => claim.form === 'div' ? { type: 'block_extension', name: 'host.inline', version: '1',
        children: [], fallback: claim.node.children,
        slots: { body: claim.node.children.flatMap((block) => block.type === 'paragraph' ? block.children : []) },
        ...(claim.node.pos === undefined ? {} : { pos: claim.node.pos }) } : null }
    expect(lint('::: inline\n[link] (/url)\n:::\n', { extensions: [inlineOnly] })
      .map((finding) => finding.code)).toContain('link-gap-before-destination')
  })

  it('keeps fallback content when a block slot omits an inline child', () => {
    const partial: ExtensionDefinition = { name: 'host.partial', version: '1',
      matcher: { form: 'div', name: 'partial' }, props: {}, slots: { body: { kind: 'block' } }, children: 'none',
      transform: (claim) => claim.form === 'div' ? { type: 'block_extension', name: 'host.partial', version: '1',
        children: [], fallback: claim.node.children,
        slots: { body: claim.node.children.map((block) => block.type === 'paragraph'
          ? { ...block, children: block.children.slice(0, 1) } : block) },
        ...(claim.node.pos === undefined ? {} : { pos: claim.node.pos }) } : null }
    expect(lint('::: partial\na ![alt][missing]\n:::\n', { extensions: [partial] })
      .map((finding) => finding.code)).toContain('unresolved-reference-link')
  })

  it('does not revisit a fallback after footnote numbering', () => {
    const source = '::: details\n[^n] ![alt][missing]\n:::\n\n[^n]: note\n'
    expect(lint(source, options).filter((finding) => finding.code === 'unresolved-reference-link'))
      .toHaveLength(1)
  })

  it('does not revisit a fallback after caption numbering', () => {
    const source = '::: details\n| a |\n^ Table # ![alt][missing]\n:::\n'
    expect(lint(source, options).filter((finding) => finding.code === 'unresolved-reference-link'))
      .toHaveLength(1)
  })

  it('resolves cross-references to ids in the body', () => {
    expect(lint('::: details\n{#x}\n# H\n\nSee </#x>.\n:::\n', options)).toEqual([])
    expect(lint('::: details\n# H\n\nSee </#h>.\n:::\n', options)
      .find((finding) => finding.code === 'broken-crossref')?.message).toContain('differs only in case')
  })

  it('suggests generated ids in source order', () => {
    const source = '::: details\n# Foo\n\n# foo\n\n[x](#FOO)\n:::\n'
    expect(lint(source, options).find((finding) => finding.code === 'broken-fragment-link')?.message)
      .toContain('the id "Foo" differs only in case')
    const mixed = '::: details\n# Foo\n\n{#foo}\n# Bar\n\n[x](#FOO)\n:::\n'
    expect(lint(mixed, options).find((finding) => finding.code === 'broken-fragment-link')?.message)
      .toContain('the id "Foo" differs only in case')
  })

  it('locates an unclosed fence on its claimed node', () => {
    expect(lint('::: details\na\n', options)).toEqual([expect.objectContaining({
      code: 'unclosed-container-fence', path: '/children/0', range: { startOffset: 0, endOffset: 13 },
    })])
  })

  it('keeps included file paths and byte ranges separate', () => {
    const result = parseWithDiagnostics('{{ a }}\n\n{{ b }}\n', { extensions: [detailsExtension],
      includes: { resolver: ({ path }) => ({ id: path, text: '::: details\na\n' }) } })
    expect(result.diagnostics.map(({ path, range, file, includedBy }) => ({ path, range, file, includedBy })))
      .toEqual([
        { path: '/children/0/children/0', range: { startOffset: 0, endOffset: 13 }, file: 'a',
          includedBy: [{ range: { startOffset: 0, endOffset: 7 } }] },
        { path: '/children/1/children/0', range: { startOffset: 0, endOffset: 13 }, file: 'b',
          includedBy: [{ range: { startOffset: 9, endOffset: 16 } }] },
      ])
  })

  it('locates each inclusion of the same file separately', () => {
    const result = parseWithDiagnostics('{{ a }}\n\n{{ a }}\n', { extensions: [detailsExtension],
      includes: { resolver: ({ path }) => ({ id: path, text: '::: details\na\n' }) } })
    expect(result.diagnostics.map(({ path, file, includedBy }) => ({ path, file, includedBy })))
      .toEqual([
        { path: '/children/0/children/0', file: 'a', includedBy: [{ range: { startOffset: 0, endOffset: 7 } }] },
        { path: '/children/1/children/0', file: 'a', includedBy: [{ range: { startOffset: 9, endOffset: 16 } }] },
      ])
  })
})
