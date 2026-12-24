// C2-I-023, C2-W-022, C2-W-117: where a line comment stands behind an opener, and a line feed in its value (carve#8619, carve#8620).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const caps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const soft: Inline = { type: 'soft_break' }

function written(document: DocumentNode): [source: string, losses: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ code, path }) => `${code[0]} ${path?.replace('/children/0', '')}`)]
}
const write = (...children: Block[]) => written({ type: 'document', astVersion: '3.0', children })
const inline = (...children: Inline[]) => write(paragraph(...children))

describe('a line comment behind an opener (carve#8619)', () => {
  it.each([
    '{* %% hi\nz*}', '{/ %% hi\nz/}', '{_ %% hi\nz_}', '{= %% hi\nz=}', '{~ %% hi\nz~}', '{^ %% hi\nz^}', '{, %% hi\nz,}',
    '{+ %% hi\nz+}', '{- %% hi\nz-}', '{* %% hi\n*}', '{* %%\nz*}', '[ %% hi\nz](u)', '[ %% hi\nz]{.c}', 'a^[ %% hi\nz]',
    ':wiki[ %% hi\nz]', '*{/ %% hi\nz/}*', '[{* %% hi\nz*}](u)', '> {* %% hi\n> z*}', '- [ %% hi\n  z](u)',
  ])('comes back unchanged in %j', (source) => {
    expect(written(parse(`${source}\n`))).toEqual([`${source}\n`, []])
  })

  it('reports only what the first of two comments takes', () => {
    expect(inline(strong(comment('hi'), comment('hi'), text('x'), text(' y'), soft, text('z')))).toEqual(['{* %% hi %% hix y\nz*}\n',
      ['f /children/0/children/0/value', 's /children/0/children/1', 'f /children/0/children/2/value', 'f /children/0/children/3/value']])
  })

  it('keeps the space where a node without marks starts with the comment', () => {
    expect(inline(strong(caps(comment('hi')), soft, text('z')))).toEqual(['{* %% hi\nz*}\n', ['s /children/0/children/0']])
    expect(inline(text('A'), caps(comment('hi')))).toEqual(['A %% hi\n', ['s /children/1']])
    expect(inline(text('A '), caps(comment('hi')))[0]).toBe('A %% hi\n')
    expect(inline(caps(comment('hi')), soft, text('z'))[0]).toBe('%% hi\nz\n')
  })
})

describe('a line feed in the value of a line comment (carve#8620)', () => {
  it.each([
    ['hi\nz', 'A %% hi z\n'], ['hi\n', 'A %% hi\n'], ['\n', 'A %%\n'], ['hi ', 'A %% hi\n'], ['a\n\nb\n', 'A %% a  b\n'],
  ])('is a space in %j', (value, source) => {
    expect(inline(text('A'), comment(value))).toEqual([source, ['f /children/1/value']])
  })

  it('keeps the space inside the line', () => {
    expect(inline(text('A'), comment('hi\n'), text('x'))).toEqual(['A %% hi x\n', ['f /children/1/value', 'f /children/2/value']])
    expect(inline(text('A'), comment('hi\n'), soft, text('z'))).toEqual(['A %% hi\nz\n', ['f /children/1/value']])
    expect(inline(text('A'), caps(comment('hi\n')), soft, text('z'))[0]).toBe('A %% hi\nz\n')
  })

  it('leaves no space before a line end behind it', () => {
    expect(inline(text('a'), comment('x\n'), caps(soft, text('z')))[0]).toBe('a %% x\nz\n')
    expect(inline(text('a'), comment('x\n'), text(''), soft, text('z'))[0]).toBe('a %% x\nz\n')
    expect(inline(text('a'), caps(comment('x\n')), caps(), soft, text('z'))[0]).toBe('a %% x\nz\n')
    expect(inline(text('a'), comment('x\n'), { type: 'hard_break' }, text('z'))[0]).toBe('a %% x \\\nz\n')
  })

  it('reports each text it takes in a paragraph too long to compare', () => {
    expect(inline(text('a'.repeat(200_010)), comment('x\n'), text('x'), text('y'))[1])
      .toEqual(['f /children/1/value', 'f /children/2/value', 'f /children/3/value'])
  })

  it('takes time linear in the line feeds', () => {
    expect(inline(text('a'), comment(`${'\n'.repeat(200_000)}x`))[0]).toBe(`a %% ${' '.repeat(200_000)}x\n`)
  })

  it('is a space where the comment is a block', () => {
    expect(write({ type: 'comment', form: 'line', value: 'hi\nz' }, paragraph(text('a')))).toEqual(['%% hi z\n\na\n', ['f /value']])
    expect(write({ type: 'block_quote', children: [{ type: 'comment', form: 'line', value: 'a\nb' }] }))
      .toEqual(['> %% a b\n', ['f /children/0/value']])
  })
})
