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
})
