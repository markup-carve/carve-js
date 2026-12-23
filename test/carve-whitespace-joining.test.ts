import { describe, expect, it } from 'vitest'
import { format, render } from '../src/index.ts'

describe('C2-H-139: values of an unresolved reference (carve#8438)', () => {
  it.each(['\ufeff', '\r', '\f', '\u2028', '\u2000'])('writes %j bare', (value) => {
    for (const reference of ['[][a]', '[a][]', '![][a]']) {
      expect(render(`${reference}{k=${value}}`)).toBe(`<p>${reference}{k=${value}}</p>`)
    }
  })

  it.each([' ', '\t'])('quotes %j', (value) => {
    expect(render(`[][a]{k="x${value}y"}`)).toBe(`<p>[][a]{k="x${value}y"}</p>`)
  })
})

describe('C2-H-174: the name of a task (carve#8450)', () => {
  const name = (source: string): string | undefined => /aria-label="([^"]*)"/u.exec(render(source))?.[1]

  it('keeps U+FEFF, which is no white space', () => {
    expect(name('- [ ] \ufeff')).toBe('\ufeff')
    expect(name('- [ ] > a\ufeff')).toBe('a\ufeff')
  })

  it('reads a long run of inner spaces in linear time', () => {
    const inner = ' '.repeat(200_000)
    expect(name(`- [ ] a${inner}b`)).toBe(`a${inner}b`)
  }, 20_000)

  it('falls back for white space alone', () => {
    expect(name('- [ ] \u2002')).toBe('Task')
  })
})

describe('C2-I-026, C2-I-050: a joining character behind braced comments (carve#8453)', () => {
  for (const mark of ['*', '/']) for (const joining of ['\u0301', '\ufe0f', '\u200d']) {
    const tag = mark === '*' ? 'strong' : 'em'
    it.each([
      [`${mark}x${mark}{%%}${joining}`, `${mark}x${mark}${joining}`],
      [`${mark}{%%}${joining}x${mark}`, `${mark}${joining}x${mark}`],
      [`${mark}x${mark}{%a%}{%b%}${joining}`, `${mark}x${mark}${joining}`],
      [`${mark}x${mark}{% c %}${joining} a${mark}`, `<${tag}>x${mark}${joining} a</${tag}>`],
      [`{${mark}{%%}${joining}x${mark}}`, `<${tag}>${joining}x</${tag}>`],
      [`${mark}x{%%}${joining}${mark}`, `<${tag}>x${joining}</${tag}>`],
      [`{${mark}x${mark}}{%%}${joining}`, `<${tag}>x</${tag}>${joining}`],
    ])('%j', (source, html) => {
      expect(render(source)).toBe(`<p>${html}</p>`)
      expect(render(format(source))).toBe(`<p>${html}</p>`)
    })
  }

  it('reads no braced comment across a comment-only line (C2-B-138)', () => {
    expect(render('*x*{%a\n%% z\nb%}\u0301')).toBe('<p><strong>x</strong>{%a\nb%}\u0301</p>')
  })

  it('stops at a comment opener that is text itself', () => {
    expect(render('*x*{%\u0301a%}\u0301')).toBe('<p><strong>x</strong>{%\u0301a%}\u0301</p>')
  })
})
