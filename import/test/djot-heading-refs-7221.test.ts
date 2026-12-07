import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

describe('Djot auto heading references use native ids (carve#7221)', () => {
  it('uses the second native collision suffix after NUL replacement', () => {
    const source = importDocument('# A b\0\n\n# A-b\0\n\n[A-b\0][]', { from: 'djot' }).source
    expect(source).toBe('= A b�\n\n= A-b�\n\n[A-b�](#A-b�-2)\n')
    expect(render(source)).toContain('<a href="#A-b�-2">A-b�</a>')
  })

  it('keeps the selected heading when NUL replacement makes its text equal to an earlier heading', () => {
    const source = importDocument('# a�b\n\n# a\0b\n\n[a\0b][]', { from: 'djot' }).source
    expect(source).toBe('= a�b\n\n= a�b\n\n[a�b](#a�b-2)\n')
    expect(render(source)).toContain('<a href="#a�b-2">a�b</a>')
  })

  it('remaps a nested heading and its image reference without changing an explicit link (carve-js#6356)', () => {
    const input = '# A b\0\n\n> # A-b\0\n>\n> [A-b\0][]\n\n[x](#A-b\0-1)\n\n![A-b\0][]'
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('[A-b�](#A-b�-2)')
    expect(source).toContain('[x](#A-b�-1)')
    expect(source).toContain('![A-b�](#A-b�-2)')
  })

  it('uses the final id after an authored id reserves a generated slug', () => {
    const input = '{#A-b�}\npara\n\n# A b\0\n\n[A b\0][]'
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('[A b�](#A-b�-2)')
  })

  it('keeps an authored heading target when an earlier generated id collides (carve-js#6219)', () => {
    const empty = importDocument('#\n\n{#s-1}\n# x\n\n[x][]\n', { from: 'djot', allowLosses: ['structure-unspellable'] })
    expect(empty.source).toBe('{#s-1}\n= x\n\n[x](#s-1)\n')
    expect(render(empty.source)).toContain('<a href="#s-1">x</a>')

    const nonempty = importDocument('# s-1\n\n{#s-1}\n# x\n\n[x][]\n', { from: 'djot' })
    expect(nonempty.source).toContain('[x](#s-1)')
    expect(render(nonempty.source)).toContain('<a href="#s-1">x</a>')

    const generated = importDocument('# s-1\n\n{#s-1}\n# x\n\n[s-1][]\n', { from: 'djot' })
    expect(generated.source).toContain('[s-1](#s-1-2)')
    expect(render(generated.source)).toContain('<a href="#s-1-2">s-1</a>')
  })

  it('keeps the first generated target when a later authored heading repeats its key', () => {
    const input = '# A-b�\n\n# A b\0\n\n{#custom}\n# A b\0\n\n[A b\0][]'
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('[A b�](#A-b�-2)')
    expect(render(source)).toContain('<a href="#A-b�-2">A b�</a>')
  })

  it('restores a reference in a table caption', () => {
    const input = '# A b\0\n\n| x |\n|---|\n| y |\n^ [A b\0][]'
    const source = importDocument(input, { from: 'djot' }).source
    expect(source).toContain('^ [A b�](#A-b�)')
    expect(source).not.toContain('carve-djot-heading-ref')
  })

  it('keeps the existing source when the native id already agrees', () => {
    expect(importDocument('# A\n\n[A][]', { from: 'djot' }).source).toBe('= A\n\n[A](#A)\n')
  })

  it('restores a heading destination around an unresolved nested reference (carve-js#6178)', () => {
    const source = importDocument('# %% x\n\n[[q][z]][%% x]\n', { from: 'djot' }).source
    expect(source).toBe('= \\%% x\n\n[[q][z]](#x)\n')
    expect(source).not.toContain('carve-djot-heading-ref')
  })

  it('restores a native collision suffix in nested and quoted auto references', () => {
    const source = importDocument('# A b\0\n\n# A-b\0\n\n> [[q][z]][A-b\0]\n', { from: 'djot' }).source
    expect(source).toContain('> [[q][z]](#A-b�-2)')
    expect(source).not.toContain('carve-djot-heading-ref')
  })
})
