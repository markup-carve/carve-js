import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7150: a reference whose text differs from its definition key', () => {
  it('writes the full form when the text differs by case or markup', () => {
    const link = fromGfm('[Foo]\n\n[foo]: /url "title"\n')
    expect(link).toBe('[Foo][foo]\n\n[foo]: /url "title"\n')
    expect(render(link)).toBe('<p><a href="/url" title="title">Foo</a></p>')
    const image = fromGfm('![foo *bar*]\n\n[foo *bar*]: train.jpg "train & tracks"\n')
    expect(image).toBe('![foo bar][foo *bar*]\n\n[foo *bar*]: train.jpg "train & tracks"\n')
    expect(fromGfm('[Foo][]\n\n[foo]: /url\n')).toBe('[Foo][foo]\n\n[foo]: /url\n')
    expect(fromGfm('![Foo]\n\n[foo]: /i\n')).toBe('![Foo][foo]\n\n[foo]: /i\n')
    expect(fromGfm('[ß]\n\n[SS]: /u\n')).toBe('[ß][SS]\n\n[SS]: /u\n')
  })

  it('keeps the shortcut and collapsed forms whose text folds to the key', () => {
    for (const input of ['[foo]\n\n[foo]: /u\n', '[Foo][]\n\n[Foo]: /u\n', '[a  b]\n\n[a b]: /u\n',
      '[a\\]b]\n\n[a\\]b]: /u\n', '> [!NOTE][]\n> x\n\n[!NOTE]: /u\n']) {
      expect(fromGfm(input), input).toBe(input)
    }
  })
})
