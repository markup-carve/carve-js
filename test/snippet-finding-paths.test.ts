// C2-A-173, C2-N-093: render findings of a snippet-expanded render point into the authored tree (carve-js#6385).
import { describe, expect, it } from 'vitest'
import { type Node, parse, renderView, renderWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'

function at(tree: unknown, path: string): unknown {
  let node = tree
  for (const step of path.split('/').slice(1)) node = (node as Record<string, unknown> | undefined)?.[step]
  return node
}

function located(source: string): { code: string, path: string | undefined, range: string | undefined }[] {
  const bytes = new TextEncoder().encode(source)
  return renderWithDiagnostics(source).diagnostics.map((entry) => ({
    code: entry.code,
    path: entry.path,
    range: entry.range === undefined ? undefined
      : new TextDecoder().decode(bytes.subarray(entry.range.startOffset, entry.range.endOffset)),
  }))
}

describe('render findings around snippet copies', () => {
  it('places a finding on a copied node at the node of the definition', () => {
    expect(located('{$v}{c}: []{data-carve-raw=l}\n{{ $v }}')).toEqual([
      { code: 'carrier-attribute-dropped', path: '/children/0/children/0', range: 'data-carve-raw=l' },
    ])
    expect(located('{$v}: [x](javascript:a)\n\n> a {{ $v }}')).toEqual([
      { code: 'destination-denied', path: '/children/0/children/0/href', range: 'javascript:a' },
    ])
  })

  it('places a finding in a nested copy at the innermost definition', () => {
    expect(located('{$w}: [x](javascript:a)\n{$v}: b {{ $w }}\n\na {{ $v }}')).toEqual([
      { code: 'destination-denied', path: '/children/0/children/0/href', range: 'javascript:a' },
    ])
  })

  it('keeps the authored index of a node after a copy of several nodes', () => {
    expect(located('{$v}: *a* `b` c\n\nx {{ $v }} [y](javascript:c)')).toEqual([
      { code: 'destination-denied', path: '/children/1/children/3/href', range: 'javascript:c' },
    ])
    expect(located('{$v}: *a* `b` c\n\n{{ $v }}\n\n{{ $v }}\n\n{{ $missing }}')).toEqual([
      { code: 'snippet-unresolved', path: '/children/3', range: '{{ $missing }}' },
    ])
  })

  it('C2-N-063: ranges a finding in an included definition in that file, not in the top-level source', () => {
    const files: Record<string, string> = { 'c.crv': '{$v}: [x](javascript:a)\n\n[d](javascript:a)\n' }
    const includes = ({ path }: { path: string }) => Object.hasOwn(files, path) ? { text: files[path]!, id: path } : { error: 'not-found' as const }
    const { diagnostics } = renderWithDiagnostics('hello javascript:a\n\n{{ c.crv }}\n\n{{ $v }} javascript:a\n', { includes })
    expect(diagnostics.map((entry) => [entry.path, entry.file, entry.range])).toEqual([
      ['/children/1/children/1/children/0/href', 'c.crv', { startOffset: 29, endOffset: 41 }],
      ['/children/1/children/0/children/0/href', 'c.crv', { startOffset: 10, endOffset: 22 }],
    ])
  })

  it('leaves the writer walking the render view as it stands', () => {
    const view = renderView('{$v}: *a* `b` c\n\nx {{ $v }} y\n')
    const strip = (node: Node): void => {
      delete (node as { origin?: unknown }).origin
      for (const child of (node as { children?: Node[] }).children ?? []) strip(child)
    }
    strip(view)
    const copied = (view.children[1] as { children: Node[] }).children[1]!
    copied.attrs = { keyValues: [['k', 'a\nb']] }
    expect(writeWithDiagnostics(view).diagnostics.map((entry) => [entry.code, entry.path]))
      .toEqual([['field-unspellable', '/children/1/children/1/attrs/keyValues/0/1']])
  })

  it('gives every render finding a path that resolves in the parsed tree', () => {
    const sources = [
      '{$v}: *a* [x](javascript:a) c\n\n- x {{ $v }} {{ $v }} [y](javascript:b) {{ $u }}\n- {{ $v }}{data-carve-raw=q}\n',
      '{$v}{data-carve-raw=k}: a []{data-carve-raw=l}\n\n{{ $v }}\n\n> {{ $v }} b []{data-carve-raw=m}\n',
      '{$w}: {{ $w }} []{data-carve-raw=l}\n{$v}: {{ $w }} {{ $w }}\n\n| {{ $v }} | [y](javascript:b) |\n',
    ]
    for (const source of sources) {
      const tree = parse(source)
      const { diagnostics } = renderWithDiagnostics(source)
      expect(diagnostics.length, source).toBeGreaterThan(0)
      for (const entry of diagnostics) expect(at(tree, entry.path ?? ''), `${source} ${entry.code} ${entry.path}`).toBeDefined()
    }
  })
})
