// C2-W-088, C2-I-047: a star or slash directly behind a bare name cannot open, so a reported kind leaves it bare (carve#8963).
import { describe, expect, it } from 'vitest'
import type { Inline } from '../src/ast.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'

describe('a delimiter directly behind a bare name', () => {
  it.each([
    ['the ticket input', 'g[^f][[w]]{,s,}{,s,}[s]{#i}\n1. @u*b*#tag{.c}![i](u)[^f]`c`\\*{.c}\n2. {.c}\\*^[note]x<https://a.b>^[note]\n'],
    ['a tag', '#b*`\\*c*\n'],
    ['a mention', '@b*[\\*c*\n'],
    ['a slash', '#b/`\\/c/\n'],
    ['an abbreviation', '*[HTML]: Hyper\n\nHTML*`\\*c*\n'],
  ])('takes no backslash: %s', (_name, source) => {
    expect(format(source)).toBe(source)
  })

  it('takes the backslash behind a symbol, which ends in punctuation', () => {
    const source = ':smile:\\*`\\*c*\n'
    expect(format(source)).toBe(source)
  })

  const text = (value: string): Inline => ({ type: 'text', value })
  const mention = (target: string): Inline => ({ type: 'mention', target, kind: 'user' })
  const write = (...children: Inline[]): [string, (string | undefined)[]] => {
    const { source, diagnostics } = writeWithDiagnostics({
      type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
    })
    return [source, diagnostics.map(({ path }) => path)]
  }

  it('takes no backslash behind a mention whose attributes are lost', () => {
    const [source, lost] = write({ ...mention('b'), attrs: { classes: ['c'] } }, text('*a *c*'))
    expect(source).toBe('@b*a \\*c*\n')
    expect(lost).toHaveLength(1)
    expect(format(source)).toBe(source)
  })

  it('keeps the spelling and the report of a mention that does not form', () => {
    expect(write(text('*a'), mention('b'), text('*} c'))).toEqual(['\\*a@b*} c\n', ['/children/0/children/1']])
    expect(write(text('*}'), mention('é'), text('*`\u0301b'))[1]).toEqual(['/children/0/children/1'])
    expect(write(text('*/%% /'), mention('1'), text('/ x'))[1]).toEqual(['/children/0/children/1'])
    const comment: Inline = { type: 'comment', form: 'braced', value: 'c' }
    expect(write(text('*a'), comment, mention('b'), text('*} c'))).toEqual(['\\*a{% c %}@b*} c\n', ['/children/0/children/2']])
  })

  it('keeps the report of a tag behind a ruby that holds names', () => {
    const tag = (name: string): Inline => ({ type: 'tag', name })
    const strong: Inline = { type: 'strong', children: [mention('b'), text('*'), text('/')] }
    const ruby: Inline = {
      type: 'ruby', pairs: [{ type: 'ruby_pair', base: [tag('t'), text('/'), text('*)'), text('*'), text('/')], annotation: [strong] }],
    }
    expect(write(ruby, text(' '), tag('é'))).toEqual(
      ['#t/\\*)*\\/(*@b*/*) #é\n', ['/children/0/children/0', '/children/0/children/2']])
  })

  it('reports only the lost name where another name does not form', () => {
    const strong: Inline = { type: 'strong', children: [mention('bob'), text('*, c'), mention('jim')] }
    expect(write(text('*a '), strong)).toEqual(['\\*a *@bob\\*\\, c@jim*\n', ['/children/0/children/1/children/2']])
  })

  it('keeps the report of a mention in small caps behind a letter', () => {
    const caps: Inline = { type: 'small_caps', children: [mention('b'), text('*} c')] }
    expect(write(text('*a'), caps)).toEqual(
      ['\\*a@b*} c\n', ['/children/0/children/1', '/children/0/children/1/children/0']])
  })

  it.each(['\\*a {*@bob\\*, c*}\n', '\\/a {/@bob\\/, c/}\n'])('keeps the braces of a pair as behind a letter: %s', (source) => {
    expect(format(source)).toBe(source)
  })
})
