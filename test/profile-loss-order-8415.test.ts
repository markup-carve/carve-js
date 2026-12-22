// C2-H-205 and C2-X-036: the losses of a profile follow the output, in its order and in the copy of an extension it holds.
import { describe, expect, it } from 'vitest'
import { details, spoiler, tableOfContents } from '../public/extensions.ts'
import { type Block, type DocumentNode } from '../src/ast.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'
import { parse, render, type RenderOptions, renderWithDiagnostics } from '../src/index.ts'
import type { ExtensionRenderer } from '../src/extensions/types.ts'

const DETAILS = '::: details "Test"\n`<b>hi</b>`{=html}\n:::\n'
const DEGRADED = 'profile-construct-degraded'
const FALLBACK = 'extension-fallback-rendered'

function losses(source: string, options: RenderOptions = {}): string[] {
  return renderWithDiagnostics(source, { profile: 'article', ...options }).diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)
}

function withRenderer(render: NonNullable<ExtensionRenderer['render']>): RenderOptions {
  return { extensions: details().extensions, renderers: { 'carve.details': { version: '1', render } } }
}

describe('losses in an extension', () => {
  const { extensions } = details()

  it('reports the fallback, then what the profile degraded in it', () => {
    expect(losses(DETAILS, { extensions })).toEqual([`${FALLBACK} /children/0`, `${DEGRADED} /children/0/fallback/1/children/0`])
  })

  it('counts the copy that is not written for no limit', () => {
    const result = renderWithDiagnostics(DETAILS, { extensions, profile: 'article', maxLosses: 1 })
    expect(result.diagnostics.map(({ code }) => code)).toEqual([FALLBACK])
    expect(result.suppressedDiagnostics).toBe(1)
    expect(() => render(DETAILS, { ...details(), profile: 'article', strictLosses: true }))
      .toThrow(new RegExp(`: ${DEGRADED}$`, 'u'))
  })

  it('names the slots that a renderer wrote', () => {
    expect(losses('::: details "T `<s>`{=html}"\n`<b>`{=html}\n:::\n', details())).toEqual([
      `${DEGRADED} /children/0/slots/title/1`, `${DEGRADED} /children/0/slots/body/0/children/0`,
    ])
    expect(losses('::: details "` <s> `{=html}"\nx\n:::\n', details())).toEqual([`${DEGRADED} /children/0/slots/title/0`])
  })

  it('leaves out a slot that the renderer did not write', () => {
    const title = withRenderer((node, host) => host.inlines(node.type === 'block_extension' ? node.slots?.['title'] ?? [] : []))
    expect(losses('::: details "T `<s>`{=html}"\n`<b>`{=html}\n:::\n', title)).toEqual([`${DEGRADED} /children/0/slots/title/1`])
  })

  it('names the fallback that a renderer returned', () => {
    const fallback = withRenderer((node, host) => host.blocks(node.type === 'block_extension' ? node.fallback : []))
    expect(losses(DETAILS, fallback)).toEqual([`${DEGRADED} /children/0/fallback/1/children/0`])
  })

  it('names the fallback after a renderer failure', () => {
    const failing = withRenderer(() => { throw new Error('no') })
    expect(losses(DETAILS, failing)).toEqual([
      'extension-renderer-failed /children/0', `${DEGRADED} /children/0/fallback/1/children/0`,
    ])
  })

  it('reports an extension that the profile refuses once', () => {
    expect(losses(DETAILS, { extensions, profile: 'comment' })).toEqual([`${DEGRADED} /children/0`])
  })

  it('names the children or the fallback of an inline extension', () => {
    const source = ':spoiler[a `<b>`{=html}]\n'
    expect(losses(source, { extensions: spoiler().extensions }))
      .toEqual([`${FALLBACK} /children/0/children/0`, `${DEGRADED} /children/0/children/0/fallback/1`])
    expect(losses(source, spoiler())).toEqual([`${DEGRADED} /children/0/children/0/children/1`])
  })

  it('follows an extension inside the slot of another one', () => {
    const both = { extensions: [...extensions, ...spoiler().extensions], renderers: { ...details().renderers, ...spoiler().renderers } }
    expect(losses('::: details "T"\n:spoiler[`<b>`{=html}]\n:::\n', both))
      .toEqual([`${DEGRADED} /children/0/slots/body/0/children/0/children/0`])
  })

  it('reports a heading in the table of contents and at its own place', () => {
    const toc = tableOfContents()
    const found = losses('# a `<b>`{=html}\n', toc)
    expect(found.at(-1)).toBe(`${DEGRADED} /children/1/children/1`)
    expect(found).toHaveLength(2)
  })
})

describe('losses in the order of the render', () => {
  it('puts a refused destination before a later degraded node', () => {
    expect(losses('![a](javascript:x)\n\n`<i>`{=html}\n')).toEqual([
      'destination-denied /children/0/children/0/src', `${DEGRADED} /children/1/children/0`,
    ])
  })

  it('reports the body of a note where the notes are written', () => {
    expect(losses('a[^n]\n\n[^n]: `<b>`{=html}\n\n`<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/2/children/0`, `${DEGRADED} /children/1/children/0/children/0`,
    ])
    expect(losses('a^[`<b>`{=html}]\n\n`<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/1/children/0`, `${DEGRADED} /children/0/children/1/children/0`,
    ])
    expect(losses('a[^n]\n\n::: footnotes\n:::\n\n[^n]: `<b>`{=html}\n\n`<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/2/children/0/children/0`, `${DEGRADED} /children/3/children/0`,
    ])
  })

  it('orders two notes by their references', () => {
    expect(losses('a[^m] b[^n]\n\n[^n]: `<b>`{=html}\n\n[^m]: `<i>`{=html}\n')).toEqual([
      `${DEGRADED} /children/2/children/0/children/0`, `${DEGRADED} /children/1/children/0/children/0`,
    ])
  })

  it('gives no entry for a note without a reference', () => {
    expect(losses('a\n\n[^n]: `<b>`{=html}\n')).toEqual([])
  })
})

describe('losses of an export', () => {
  const document = parse(DETAILS, { extensions: details().extensions })

  it.each([['Markdown', toMarkdown], ['plain text', toPlainText], ['ANSI', toAnsi]])('names the fallback in %s', (_, write) => {
    const paths = write(document, { profile: 'article' }).diagnostics.filter(({ code }) => code === DEGRADED).map(({ path }) => path)
    expect(paths).toEqual(['/children/0/fallback/1/children/0'])
  })
})

it('gives the tree back as it was', () => {
  const shared: Block[] = [{ type: 'raw_block', format: 'html', value: '<b>' }]
  const document: DocumentNode = { type: 'document', astVersion: '3.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }], children: [
    { type: 'block_extension', name: 'x.y', version: '1', children: shared, fallback: shared },
  ] }
  const before = JSON.stringify(document.children)
  renderWithDiagnostics(document, { profile: 'article' })
  toMarkdown(document, { profile: 'article' })
  expect(JSON.stringify(document.children)).toBe(before)
})
