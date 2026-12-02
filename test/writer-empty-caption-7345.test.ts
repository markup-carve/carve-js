import { describe, expect, it } from 'vitest'
import { type DocumentNode, parse, writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../public/import.ts'

const hosts = [
  '![](i.png)',
  '```\nx\n```',
  '| a |\n| b |',
  '> q',
  '::: figure\n![a](b)\n:::',
]

/** Prefer the innermost matching host, including one nested in another quote. */
function hostAt(document: DocumentNode, type: string): { node: Record<string, unknown>, path: string } {
  function find(value: unknown, path: string): { node: Record<string, unknown>, path: string } | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const node = value as Record<string, unknown>
    const children = node.children
    if (Array.isArray(children)) for (const [at, child] of children.entries()) {
      const found = find(child, `${path}/children/${at}`)
      if (found !== null) return found
    }
    return node.type === type && (type !== 'paragraph' || node.role === 'image') ? { node, path } : null
  }
  const found = find(document, '')
  if (found === null) throw new Error(`no ${type} host`)
  return found
}

function wrapped(source: string, kind: number): string {
  const lines = source.split('\n')
  if (kind === 1) return lines.map(line => `> ${line}`).join('\n')
  if (kind === 2) return `- ${lines[0]}${lines.slice(1).map(line => `\n  ${line}`).join('')}`
  if (kind === 3) return `::: note\n${source}\n:::`
  if (kind === 4) return `- > ${lines[0]}${lines.slice(1).map(line => `\n  > ${line}`).join('')}`
  return source
}

const templates = [
  (n: number): string => `![alt](img${n}.png)`,
  (n: number): string => `\`\`\`\ncode${n}\n\`\`\``,
  (n: number): string => `| cell${n} |\n| row |`,
  (n: number): string => `> quote${n}`,
  (n: number): string => `::: figure\n![alt](img${n}.png)\n:::`,
]
const types = ['paragraph', 'code_block', 'table', 'block_quote', 'figure_group']

function* captionVariants(): Generator<{ source: string, type: string }> {
  for (let variant = 0; variant < 1000; variant++) {
    const at = Math.floor(variant / 200)
    const n = Math.floor((variant % 200) / 20)
    const kind = Math.floor((variant % 20) / 4)
    const sibling = variant % 4
    const body = wrapped(templates[at]!(n), kind)
    yield { source: `${sibling & 1 ? 'before\n\n' : ''}${body}${sibling & 2 ? '\n\nafter' : ''}`, type: types[at]! }
  }
}

function checkCaptionVariant(source: string, type: string): void {
  const document = parse(source)
  const baseline = writeWithDiagnostics(document)
  expect(baseline.diagnostics, source).toEqual([])
  const host = hostAt(document, type)
  host.node.caption = { type: 'caption', children: [] }
  const result = writeWithDiagnostics(document)
  expect(result.source, source).toBe(baseline.source)
  expect(result.diagnostics.map(({ code, path }) => `${code} ${path}`), source)
    .toEqual([`structure-unspellable ${host.path}/caption`])
}

describe('C2-W-117: an empty caption has no spelling', () => {
  it.each(hosts)('leaves the empty caption off %s and reports only its loss', source => {
    const document = parse(source)
    const host = document.children[0]!
    Object.assign(host, { caption: { type: 'caption', children: [] } })
    const result = writeWithDiagnostics(document)
    expect(result.source).toBe(`${source}\n`)
    expect(result.diagnostics.map(({ code, path }) => `${code} ${path}`))
      .toEqual(['structure-unspellable /children/0/caption'])
  })

  it('attributes the imported empty figure caption to the caption alone', () => {
    const result = importDocument('<figure><img src="i.png" alt=""><figcaption><a></a></figcaption></figure>', { from: 'html' })
    expect(result.source).toBe('![](i.png)\n')
    expect(result.diagnostics.map(({ code, path }) => `${code} ${path}`))
      .toEqual(['structure-unspellable /children/0/caption'])
  })

  it('leaves an empty math caption out without losing the math role', () => {
    const document = parse('$$`x`')
    Object.assign(document.children[0]!, { caption: { type: 'caption', children: [] } })
    const result = writeWithDiagnostics(document)
    expect(result.source).toBe('$$`x`\n')
    expect(result.diagnostics.map(({ code, path }) => `${code} ${path}`))
      .toEqual(['structure-unspellable /children/0/caption'])
  })

  it.each([
    '```\nx\n```\n%% c',
    '::: figure\n![a](b)\n:::\n%% c',
    '> q\n%% c',
  ])('keeps the host placement of a following comment: %s', source => {
    const document = parse(source)
    const baseline = writeWithDiagnostics(document)
    Object.assign(document.children[0]!, { caption: { type: 'caption', children: [] } })
    const result = writeWithDiagnostics(document)
    expect(result.source).toBe(baseline.source)
    expect(result.diagnostics.map(({ code, path }) => `${code} ${path}`))
      .toEqual(['structure-unspellable /children/0/caption'])
  })

  it('keeps 1000 caption host variants spellable except for the empty caption', () => {
    let count = 0
    for (const { source, type } of captionVariants()) {
      checkCaptionVariant(source, type)
      count++
    }
    expect(count).toBe(1000)
  }, 30_000)
})
