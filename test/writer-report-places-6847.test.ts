import { describe, expect, it } from 'vitest'
import type { DocumentNode } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

type Fields = Record<string, unknown>

const node = (type: string, children: unknown[], more: Fields = {}): Fields => ({ type, children, ...more })
const text = (value: string): Fields => ({ type: 'text', value })
const paragraph = (...children: unknown[]): Fields => node('paragraph', children)

/** The source of a document of `children`, and what each report names. */
function written(...children: unknown[]): [source: string, losses: string[]] {
  const document = { type: 'document', astVersion: '3.0', extensions: [], children } as unknown as DocumentNode
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code.split('-')[0]} ${path}`)]
}

const definition = (key: string): Fields => ({ type: 'link_reference_definition', key, namespace: 'link', href: 'u' })

describe('two like references, of which one is lost', () => {
  const image = { type: 'image', src: 'u v', alt: '' }
  const reference = (): Fields => node('link', [image], { key: '@a', namespace: 'link', refForm: 'full' })

  it('C2-W-117: reports the one whose reserved key turns into text, not the one that the source holds', () => {
    const [source, losses] = written(
      paragraph(text('![z][a]'), node('link', [reference()], { href: 'legit' })), paragraph(reference()), definition('@a'), definition('a'))
    expect(source).toBe('!\\[z][a][[![](u v)][ \\@a]](legit)\n\n[![](u v)][ @a]\n\n[@a]: u\n\n[a]: u\n')
    expect(losses).toContain('structure /children/0/children/1/children/0')
    expect(losses).not.toContain('structure /children/1/children/0')
  })
})
