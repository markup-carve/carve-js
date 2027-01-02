import { describe, expect, it } from 'vitest'
import { type CarveRenderError, createStreamingSession, parse, render } from '../src/index.ts'
import { renderBlockFragments } from '../src/api.ts'
import { citations } from '../src/extensions/citations.ts'
import { type StreamingOptions } from '../src/streaming-session.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'

function generatedChunks(kind: string, context: (value: string) => string, sibling: string, suffix: string): [string, string] {
  if (kind === 'xref') return [`${context('See </#t>.')}${sibling}{#t}\n= Foo`, suffix]
  if (kind === 'snippet') return [`${context('See {{ $v }}.')}${sibling}`, `{$v}: ${suffix}`]
  if (kind === 'abbreviation-run') return [`${sibling}*[A]: One\n`, `*[B]: Two${suffix}\n`]
  return [`${sibling}{$a}: One\n`, `{$b}: Two${suffix}\n`]
}

function checkGeneratedSequence(kind: string, context: (value: string) => string, sibling: string, suffix: string): void {
  const options = kind.endsWith('-run') ? { roundtrip: true } : {}
  const [first, second] = generatedChunks(kind, context, sibling, suffix)
  const session = createStreamingSession(options)
  const before = session.append(first)
  const after = session.append(second)
  const source = first + second
  const fullBefore = parse(first)
  const fullAfter = parse(source)
  expect(before.tree).toEqual(fullBefore)
  expect(before.html).toBe(render(first, options))
  expect(after.tree).toEqual(fullAfter)
  expect(after.html).toBe(render(source, options))
  const oldFragments = renderBlockFragments(fullBefore, options)
  const newFragments = renderBlockFragments(fullAfter, options)
  const expected: number[] = []
  for (let index = 0; index < Math.max(fullBefore.children.length, fullAfter.children.length); index++) {
    if (JSON.stringify([fullBefore.children[index], oldFragments[index]]) !==
        JSON.stringify([fullAfter.children[index], newFragments[index]])) expected.push(index)
  }
  expect(after.changed).toEqual(expected)
}

describe('streaming session snapshots', () => {
  it('reuses 1000 sequences of locally resolved inline and block families', () => {
    const firstBlocks = ['*Emphasis* and **strong**.', '`code` and H~2~O.', 'A\\\nB.', '~~Removed~~ and __underlined__.']
    const middleBlocks = [
      '```text\nsource\n```', '---', '```js\nconst x = 1\n```', '``\nraw\n``',
      '- Item one\n- Item two', '> Quoted line', '- Parent\n  - Child', '> Quote\n> - Nested item',
    ]
    for (let seed = 0; seed < 1000; seed++) {
      const session = createStreamingSession()
      const chunks = [`${firstBlocks[seed % firstBlocks.length]}\n\n`, `${middleBlocks[seed % middleBlocks.length]}\n\nNext.\n\n`,
        `Tail ${seed}.`]
      let source = ''
      let previous = parse('')
      for (const chunk of chunks) {
        source += chunk
        const snapshot = session.append(chunk)
        const expected = parse(source)
        const before = renderBlockFragments(previous)
        const after = renderBlockFragments(expected)
        const changed: number[] = []
        for (let index = 0; index < Math.max(previous.children.length, expected.children.length); index++) {
          if (JSON.stringify([previous.children[index], before[index]]) !==
              JSON.stringify([expected.children[index], after[index]])) changed.push(index)
        }
        expect(snapshot.tree).toEqual(expected)
        expect(snapshot.html).toBe(render(source))
        expect(snapshot.changed).toEqual(changed)
        previous = expected
      }
    }
  })

  it('reuses closed plain blocks across 1000 append sequences without sharing mutable snapshots', () => {
    for (let seed = 0; seed < 1000; seed++) {
      const session = createStreamingSession()
      let source = ''
      let prior = parse('')
      for (const chunk of [`First ${seed}.\n\n`, `Middle ${seed}.\n\n`, `Last ${seed}.`]) {
        source += chunk
        const snapshot = session.append(chunk)
        const expected = parse(source)
        const before = renderBlockFragments(prior)
        const after = renderBlockFragments(expected)
        const changed: number[] = []
        for (let index = 0; index < Math.max(prior.children.length, expected.children.length); index++) {
          if (JSON.stringify([prior.children[index], before[index]]) !==
              JSON.stringify([expected.children[index], after[index]])) changed.push(index)
        }
        expect(snapshot.tree).toEqual(expected)
        expect(snapshot.html).toBe(render(source))
        expect(snapshot.changed).toEqual(changed)
        const first = snapshot.tree.children[0]
        expect(first).toBeDefined()
        if (first) Reflect.set(first, 'type', 'heading')
        prior = expected
      }
    }
  })

  it('marks an earlier cross-reference when a later heading label grows', () => {
    const session = createStreamingSession()
    const first = session.append('See </#t>.\n\n{#t}\n= Foo')
    expect(first.html).toBe('<p>See <a href="#t">Foo</a>.</p>\n<section id="t">\n  <h1>Foo</h1>\n</section>')
    const second = session.append('bar')
    expect(second.changed).toEqual([0, 1])
    expect(second.html).toBe('<p>See <a href="#t">Foobar</a>.</p>\n<section id="t">\n  <h1>Foobar</h1>\n</section>')
  })

  it('attributes profiled caption HTML to its source block', () => {
    const options = { profile: 'minimal' as const }
    const first = '|= A |= B |\n| x | y |\n^ See </#t>.\n\nOther.\n\n{#t}\n= Foo'
    const session = createStreamingSession(options)
    session.append(first)
    const next = session.append('bar')
    expect(next.tree).toEqual(parse(first + 'bar'))
    expect(next.html).toBe(render(first + 'bar', options))
    expect(next.changed).toEqual([0, 2])
  })

  it('tracks earlier HTML changed by a registered document transform', () => {
    const extension: ExtensionDefinition = { name: 'host.context', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) {
        const first = view.children[0]
        if (first?.type === 'paragraph') first.children.push({ type: 'text', value: String(view.srcByteLength) })
        return view
      } } }
    const options = { extensions: [extension] }
    const session = createStreamingSession(options)
    const before = session.append('A.\n\n')
    const after = session.append('B.')
    expect(before.tree).toEqual(parse('A.\n\n', options))
    expect(after.tree).toEqual(parse('A.\n\nB.', options))
    expect(after.html).toBe(render('A.\n\nB.', options))
    expect(after.changed).toEqual([0, 1])
  })

  it('keeps source ownership when a transform inserts or reorders root blocks', () => {
    for (const documentTransform of [
      (view: ReturnType<typeof parse>): ReturnType<typeof parse> => {
        view.children.unshift({ type: 'paragraph', children: [{ type: 'text', value: 'Prefix' }] })
        return view
      },
      (view: ReturnType<typeof parse>): ReturnType<typeof parse> => {
        view.children.reverse()
        return view
      },
    ]) {
      const extension: ExtensionDefinition = { name: 'host.order', version: '1', props: {}, slots: {},
        documentTransform: { transform: documentTransform } }
      const renderOptions = { extensions: [extension] }
      for (const positions of [true, false]) {
        const session = createStreamingSession({ ...renderOptions, positions })
        const first = 'See </#t>.\n\n{#t}\n= Foo'
        session.append(first)
        const after = session.append('bar')
        expect(after.html).toBe(render(first + 'bar', renderOptions))
        expect(after.changed).toEqual([0, 1])

        const independent = createStreamingSession({ ...renderOptions, positions })
        independent.append('A.\n\nB.\n\n')
        const third = independent.append('C.')
        expect(third.html).toBe(render('A.\n\nB.\n\nC.', renderOptions))
        expect(third.changed).toEqual([2])
      }
    }
  })

  it('keeps multiple edited roots distinct when positions are disabled', () => {
    for (const reorder of [false, true]) {
      const extension: ExtensionDefinition = { name: 'host.multiEdit', version: '1', props: {}, slots: {},
        documentTransform: { transform(view) {
          for (const node of view.children) {
            if (node.type === 'paragraph') node.children.push({ type: 'text', value: '!' })
          }
          if (reorder) view.children.reverse()
          return view
        } } }
      const options = { extensions: [extension] }
      const first = 'See </#t>.\n\nStable.\n\n{#t}\n= Foo'
      const session = createStreamingSession({ ...options, positions: false })
      session.append(first)
      const next = session.append('bar')
      expect(next.html).toBe(render(first + 'bar', options))
      expect(next.changed).toEqual([0, 2])
    }
  })

  it('carries source owners through a chain of document transforms', () => {
    const edit: ExtensionDefinition = { name: 'host.edit', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) {
        for (const node of view.children) if (node.type === 'paragraph') node.children.push({ type: 'text', value: '!' })
        return view
      } } }
    const reorder: ExtensionDefinition = { name: 'host.reorder', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) { view.children.reverse(); return view } } }
    const options = { extensions: [edit, reorder] }
    const first = 'See </#t>.\n\nStable.\n\n{#t}\n= Foo'
    const session = createStreamingSession({ ...options, positions: false })
    session.append(first)
    const next = session.append('bar')
    expect(next.html).toBe(render(first + 'bar', options))
    expect(next.changed).toEqual([0, 2])
  })

  it('keeps owners when a transform replaces positionless roots in place', () => {
    const extension: ExtensionDefinition = { name: 'host.replace', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) {
        view.children = view.children.map((node) => node.type === 'paragraph'
          ? { ...node, children: [...node.children, { type: 'text', value: '!' }] } : node)
        return view
      } } }
    const options = { extensions: [extension] }
    const session = createStreamingSession({ ...options, positions: false })
    session.append('A.\n\nB.\n\n')
    const next = session.append('C.')
    expect(next.html).toBe(render('A.\n\nB.\n\nC.', options))
    expect(next.changed).toEqual([2])
  })

  it('keeps owners when a transform rebuilds and reorders positionless roots', () => {
    const extension: ExtensionDefinition = { name: 'host.rebuildReorder', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) {
        view.children = view.children.map((node) => node.type === 'paragraph'
          ? { ...node, children: [...node.children, { type: 'text' as const, value: '!' }] } : node).reverse()
        return view
      } } }
    const options = { extensions: [extension] }
    const session = createStreamingSession({ ...options, positions: false })
    session.append('A.\n\nB.\n\n')
    const next = session.append('C.')
    expect(next.html).toBe(render('A.\n\nB.\n\nC.', options))
    expect(next.changed).toEqual([2])
  })

  it('keeps positional owners after a transform with unchanged JSON', () => {
    const swap: ExtensionDefinition = { name: 'host.equalSwap', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) {
        const [first, second] = view.children
        if (first?.type === 'paragraph' && second?.type === 'paragraph') [view.children[0], view.children[1]] = [second, first]
        return view
      } } }
    const edit: ExtensionDefinition = { name: 'host.firstEdit', version: '1', props: {}, slots: {},
      documentTransform: { transform(view) {
        const first = view.children[0]
        if (first?.type === 'paragraph') first.children.push({ type: 'text', value: String(view.srcByteLength) })
        return view
      } } }
    const options = { extensions: [swap, edit] }
    const session = createStreamingSession({ ...options, positions: false })
    session.append('A.\n\nA.\n\n')
    const next = session.append('B.')
    expect(next.html).toBe(render('A.\n\nA.\n\nB.', options))
    expect(next.changed).toEqual([0, 2])
  })

  it('marks an earlier snippet use when its later definition arrives', () => {
    const session = createStreamingSession()
    session.append('See {{ $v }}.\n\n')
    const next = session.append('{$v}: X')
    expect(next.changed).toEqual([0, 1])
    expect(next.html).toBe('<p>See X.</p>')
  })

  it('keeps document endnotes with their reference when an unrelated block arrives', () => {
    const first = 'A^[note]\n\n'
    const session = createStreamingSession()
    session.append(first)
    const next = session.append('B.')
    expect(next.html).toBe(render(first + 'B.'))
    expect(next.changed).toEqual([1])
  })

  it('keeps section closers with their heading when an unrelated block arrives', () => {
    const first = '= H\n\nA.\n\n'
    const session = createStreamingSession()
    session.append(first)
    const next = session.append('B.')
    expect(next.html).toBe(render(first + 'B.'))
    expect(next.changed).toEqual([2])
  })

  it('keeps section closers with their heading when a later block adds endnotes', () => {
    const first = '= H\n\nA.\n\n'
    const session = createStreamingSession()
    session.append(first)
    const next = session.append('B^[x]')
    expect(next.html).toBe(render(first + 'B^[x]'))
    expect(next.changed).toEqual([2])
  })

  it('marks the first definition of a growing roundtrip run', () => {
    for (const [first, second, html] of [
      ['*[A]: One\n', '*[B]: Two\n', '<template data-carve-abbreviations>*[A]: One\n\n*[B]: Two</template>'],
      ['{$a}: One\n', '{$b}: Two\n', '<template data-carve-snippets>{$a}: One\n\n{$b}: Two</template>'],
    ] as const) {
      const session = createStreamingSession({ roundtrip: true })
      session.append(first)
      const next = session.append(second)
      expect(next.changed).toEqual([0, 1])
      expect(next.html).toBe(html)
    }
  })

  it('agrees with full reparses on 1000 context-dependent append sequences', () => {
    const contexts = [
      (value: string): string => `${value}\n\n`,
      (value: string): string => `> ${value}\n\n`,
      (value: string): string => `- ${value}\n\n`,
      (value: string): string => `1. ${value}\n\n`,
      (value: string): string => `::: note\n${value}\n:::\n\n`,
    ]
    const siblings = ['', 'Before.\n\n', '= Earlier\n\n', '***\n\n', '|= A |= B |\n| x | y |\n\n']
    const suffixes = ['X', 'xy', ' C', ' é', ' /em/', ' [link]', ' 0', ' end', '!', ' Ω']
    let checked = 0
    for (const kind of ['xref', 'snippet', 'abbreviation-run', 'snippet-run']) {
      for (const context of contexts) for (const sibling of siblings) for (const suffix of suffixes) {
        checkGeneratedSequence(kind, context, sibling, suffix)
        checked++
      }
    }
    expect(checked).toBe(1000)
  }, 60_000)

  it('retains prior snapshots and resolves definitions arriving later', () => {
    const session = createStreamingSession()
    const first = session.append('See [target][].\n\n')
    const second = session.append('[target]: /later')
    expect(first.tree).toEqual(parse('See [target][].\n\n'))
    expect(first.html).toBe(render('See [target][].\n\n'))
    expect(second.tree).toEqual(parse('See [target][].\n\n[target]: /later'))
    expect(second.html).toBe(render('See [target][].\n\n[target]: /later'))
    expect(second.changed).toContain(0)
    expect(first.tree).toEqual(parse('See [target][].\n\n'))
    expect(first.html).toBe(render('See [target][].\n\n'))
    expect(session.snapshot().changed).toEqual([])
    expect(session.finish().changed).toEqual([])
    expect(() => session.append('')).toThrow(/session/)
  })

  it('accepts byte chunks inside a UTF-8 character', () => {
    const bytes = new TextEncoder().encode('Café')
    const session = createStreamingSession()
    for (const byte of bytes) {
      const snapshot = session.append(Uint8Array.of(byte))
      const prefix = bytes.slice(0, snapshot.tree.srcByteLength)
      expect(snapshot.tree).toEqual(parse(prefix))
      expect(snapshot.html).toBe(render(prefix))
    }
  })

  it('owns bytes appended from a reusable Buffer', () => {
    const first = Buffer.from('See [x].\n\n')
    const session = createStreamingSession()
    const firstSnapshot = session.append(first)
    first[0] = 'X'.charCodeAt(0)
    const source = 'See [x].\n\n[x]: /u'
    const next = session.append('[x]: /u')
    expect(next.tree).toEqual(parse(source))
    expect(next.html).toBe(render(source))
    expect(firstSnapshot.tree).toEqual(parse('See [x].\n\n'))
  })

  it('marks a resolved older block and a new definition by their exact indexes', () => {
    const session = createStreamingSession()
    const first = session.append('See [target][].\n\nOther.\n\n')
    expect(first.changed).toEqual([0, 1])
    const second = session.append('[target]: /later')
    expect(second.changed).toEqual([0, 2])
    expect(second.tree).toEqual(parse('See [target][].\n\nOther.\n\n[target]: /later'))
    expect(first.tree.children).toHaveLength(2)
  })

  it('keeps the separator as context for later typed metadata', () => {
    const session = createStreamingSession()
    session.append('A paragraph.\n\n')
    const source = 'A paragraph.\n\n---yaml\nk: v\n---\n'
    const snapshot = session.append('---yaml\nk: v\n---\n')
    expect(snapshot.tree).toEqual(parse(source))
    expect(snapshot.html).toBe(render(source))
  })

  it('updates retained shortcut links and abbreviations as definitions arrive', () => {
    const session = createStreamingSession()
    let source = ''
    for (const chunk of ['See [x] and ABC.\n\n', '[x]: /u\n', '\n', '*[ABC]: Expansion\n', '\nMore ABC.']) {
      source += chunk
      const snapshot = session.append(chunk)
      expect(snapshot.tree).toEqual(parse(source))
      expect(snapshot.html).toBe(render(source))
    }
  })

  it('retains a closed paragraph across CRLF and whitespace-only separators', () => {
    for (const separator of ['\r\n\r\n', '\n \t\n']) {
      const session = createStreamingSession()
      session.append(`First.${separator}`)
      const source = `First.${separator}Second.`
      const snapshot = session.append('Second.')
      expect(snapshot.tree).toEqual(parse(source))
      expect(snapshot.html).toBe(render(source))
    }
  })
})

describe('one append reads and renders the document once', () => {
  it('calls the include resolver and the code renderer once per node', () => {
    let reads = 0
    let blocks = 0
    const session = createStreamingSession({
      includes: () => ({ id: 'chapter.crv', text: `Version ${++reads}` }),
      codeBlockRenderer: (_node, html) => { blocks++; return html },
    })
    reads = 0
    const snapshot = session.append('{{ chapter.crv }}\n\n```js\na\n```')
    expect([reads, blocks]).toEqual([1, 1])
    expect(JSON.stringify(snapshot.tree)).toContain('Version 1')
    expect(snapshot.html).toContain('<p>Version 1</p>')
  })

  it('gives the source lines and the refusals of render', () => {
    const source = '{:de}\n> x\n^ c\n\na {{ $s }}\n\n{$s}: t\n'
    for (const positions of [true, false]) {
      const { html, tree } = createStreamingSession({ sourceLines: true, positions }).append(source)
      expect(html).toBe(render(source, { sourceLines: true }))
      expect(tree).toEqual(parse(source, { positions }))
    }
    const strict = { strictLosses: true, profile: 'minimal' } as const
    expect(() => createStreamingSession(strict).append('= A')).toThrow('the render lost content')
  })

  it('refuses what render refuses, with the same record', () => {
    const fail = (): never => { throw new Error('no') }
    const claim: ExtensionDefinition = { name: 'org.example.c', version: '1.0', props: {}, slots: {},
      matcher: { form: 'div', name: 'sku' }, transform: fail }
    const change: ExtensionDefinition = { name: 'org.example.b', version: '1.0', props: {}, slots: {},
      documentTransform: { transform: (view) => view.children.length > 0 ? fail() : view } }
    const record = (run: () => unknown): unknown => {
      try { run() } catch (error) { return (error as CarveRenderError).diagnostics }
      return 'not refused'
    }
    const empty: ExtensionDefinition = { ...change, documentTransform: { transform: (view) => ({ ...view, children: [] }) } }
    const cases = [['::: sku\nx\n:::\n', claim], ['x {{ $unresolved }}\n', change], ['x\n', change],
      ['x {{ $unresolved }}\n', empty], ['###### h\n', empty], ['###### h\n\n[a](javascript:x)\n', change]] as const
    for (const [source, extension] of cases) {
      for (const maxLosses of [0, 1, 100]) {
        const options = { strictLosses: true, maxLosses, headingShift: source.startsWith('#') ? 1 : 0, extensions: [extension] }
        const expected = record(() => render(source, options))
        expect(expected).toHaveProperty('length')
        expect(record(() => createStreamingSession(options).append(source))).toEqual(expected)
      }
      const allowLosses = ['extension-transform-failed', 'snippet-unresolved', 'destination-denied', 'heading-shift-above-6'] as const
      const allowed = { strictLosses: true, allowLosses: [...allowLosses], extensions: [extension] }
      expect(createStreamingSession(allowed).append(source).html).toBe(render(source, allowed))
    }
  })

  it('decides a strict refusal by the one pass it made', () => {
    let calls = 0
    const includes = () => ({ id: 'f.crv', text: calls++ === 0 ? '###### Head\n' : 'ok\n' })
    const session = createStreamingSession({ strictLosses: true, headingShift: 1, includes })
    expect(() => session.append('{{ f.crv }}\n')).toThrow('heading')
    expect(calls).toBe(1)
  })

  it('shows the code renderer the positions that render shows', () => {
    for (const options of [{}, { includes: () => ({ error: 'not-found' as const }) }, { sourceLines: true }]) {
      const all: StreamingOptions = { ...options, codeBlockRenderer: (node) => `<pre>${node.pos?.startOffset}</pre>` }
      expect(createStreamingSession(all).append('```\na\n```').html).toBe(render('```\na\n```', all))
    }
  })

  it('reports only the changed blocks when a transform rebuilds several', () => {
    const standard = citations()
    const session = createStreamingSession({ extensions: [...standard.extensions!], renderers: standard.renderers! })
    session.append('*[doe]: exp\n\nSee :cite[doe].\n\n::: references\n:: doe\n: D')
    expect(session.append('oe').changed).toEqual([2])
  })

  it('runs a document transform on 130,000 blocks', () => {
    const edit: ExtensionDefinition = { name: 'org.example.e', version: '1.0', props: {}, slots: {},
      documentTransform: { transform: (view) => ({ ...view, children: [...view.children.slice(1)] }) } }
    const snapshot = createStreamingSession({ extensions: [edit] }).append('a\n\n' + 'b\n\n'.repeat(130_000))
    expect(snapshot.html.startsWith('<p>b</p>')).toBe(true)
  }, 120_000)

  it('takes a document of 130,000 blocks in one chunk', () => {
    const source = 'Status update.\n\n'.repeat(130_000)
    expect(createStreamingSession().append(source).tree.children).toHaveLength(130_000)
  }, 120_000)
})
