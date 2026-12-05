import { describe, expect, it } from 'vitest'
import { createStreamingSession, parse, render } from '../src/index.ts'

describe('streaming session snapshots', () => {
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
