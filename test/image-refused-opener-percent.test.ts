// C2-I-024, C2-I-074: the leftmost `%%` that stands in no image once each is read as text is a comment, and the content
// is read again, so an opener may form an image that a later `%%` stands in (the ruling on carve#8616).
import { expect, it } from 'vitest'
import { acquireInlineState, releaseInlineState, render } from '../src/index.ts'
import { readLiterally } from './support/literal-percent.ts'

it.each([
  ['![ %% ^[\n![ %% ^[\n]\n]\n](u)', '<img src="u" alt=" %% ^[\n![ %% ^[\n]\n]\n">'],
  ['![a %% ]\n![b %% ]\n](u)', '<img src="u" alt="a %% ]\n![b %% ]\n">'],
  ['![ %%]\n![ %%]](u)', '<img src="u" alt=" %%]\n![ %%]">'],
  ['[a![ %%]\na![ %% ]](u)', '[a<img src="u" alt=" %%]\na![ %% ]">'],
  ['![ %% ^[\n![ %% ^[\n](u)\n]\n](u)', '<img src="u" alt=" %% ^[\n![ %% ^[\n](u)\n]\n">'],
  ['![[^a][^![[k %% b]]^[]](v)][]![%%', '![[^a][^![[k'],
  // The `%%` of a label is a comment for the opener in it too.
  ['[x][![ %%](v)', '[x][!['],
  ['x^[[![[^![ %%](u)\n[! %](u)', 'x^[[![[^![\n<a href="u">! %</a>'],
  // The label of the image itself is cut first, and that comment stays.
  ['![ %%][\n![ %%]](u)', '![\n!['],
  // Behind the settled comment, the braced comment takes the bracket on the next line.
  ['![a %% ]\nb %% {%\n[ %}\n![c %% ]\n](u)', '<img src="u" alt="a %% ]\nb %% {%\n[ %}\n![c %% ]\n">'],
  // The first comment changes the label in front of the second.
  ['^[![[^][^ %%\n%%][^](v)][^](u)', '^[<img src="v" alt="[^][^ %%\n%%][^">][^](u)'],
  // The first comment makes the `%%` of the second line text, and the label behind it takes a bracket of the third.
  ['![a %% ]\nx %% [^\n![b %% [[]](u)', '<img src="u" alt="a %% ]\nx %% [^\n![b %% [[]">'],
  // The label cut at its `%%` ends on the next line once that is text.
  ['![a %% ]\nx [k][ %%\n[]![b %% ]](u)', '<img src="u" alt="a %% ]\nx [k][ %%\n[]![b %% ]">'],
])('reads the percent signs of %j', (source, html) => {
  expect(render(`${source}\n`)).toBe(`<p>${html}</p>`)
})

it('reads the line behind a note that a comment reopens again', () => {
  const html = render('![^[ %% ]\n![[^x][[ %% ]](u)]\n')
  expect(html).toContain('<p>![<a id="fnref1"')
  expect(html).toContain('<p><img src="u" alt="[^x][[ %% ]"><a href="#fnref1"')
})

// A fixed sequence, so a failure repeats.
function sequence(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
}

const PIECES = ['![', '![', '![', '[', '^[', '^[', '[^', '[^]', ']', ']', '](u)', '](v)', '][x]', '][', '][^', ' %%', ' %%', ' %% ',
  ' %% a', 'a', ' ', '\n', '\n', '\n%%', '`', '{% %}', '\\]', '[^b]', ':n[', '*', '{+']
const LINES = ['x ![ %% ]', 'x ![ %% hi', 'y %% z', '](u)', 'x ![a %% [b](c)', '![ %% `', '` b', '%} ![a %% b](u)', '![ %% {%',
  '{*{* [', '[a][b %% c]', '![k][b %% c]', '^[a ![ %% ]', 'a ![b %% c](d) e %% f', '%% ]', 'x ![ %% \\']

it('reads generated mixes as the rule applied word for word does', () => {
  const random = sequence(8616)
  const different: string[] = []
  for (let count = 0; count < 1500; count++) {
    const lines = count % 3 === 0
    const parts = Array.from({ length: 3 + random(lines ? 8 : 14) },
      () => lines ? `${LINES[random(LINES.length)]!}\n` : PIECES[random(PIECES.length)]!)
    const source = `${count % 30 === 0 ? '['.repeat(190) : ''}${parts.join('')}\n`
    if (render(source) !== readLiterally(() => render(source))) different.push(source)
  }
  expect(different).toEqual([])
})

it('reads mutations of lines that depend on the comment above as the rule applied word for word does', () => {
  const random = sequence(8672)
  const lines = ['![^[ %% ]\n![[^x][[ %% ]](u)]', '![a %% ]\nx %% [^\n![b %% [[]](u)', '![a %% ]\nx [k][ %%\n[]![b %% ]](u)']
  const different: string[] = []
  for (let count = 0; count < 1500; count++) {
    let source = lines[count % lines.length]!
    for (let edits = 1 + random(4); edits > 0; edits--) {
      const at = random(source.length + 1)
      source = `${source.slice(0, at)}${PIECES[random(PIECES.length)]!}${source.slice(at + random(3))}`
    }
    source += '\n'
    if (render(source) !== readLiterally(() => render(source))) different.push(source)
  }
  expect(different).toEqual([])
})

it('ends where only an earlier pass kept the percent signs', () => {
  const source = `${'['.repeat(198)} ^[![[^x] %% ]\n]\n`
  expect(render(source)).toBe(readLiterally(() => render(source)))
})

it.each([40, 4000])('forms %i images where the comment above frees each opener from a label', (count) => {
  expect(render('![a %% [^\n![b %% ](u)\n'.repeat(count)).split('<img')).toHaveLength(count + 1)
})

it('looks once behind percent signs that cut many labels', () => {
  const time = (count: number): number => {
    const source = `![a %% b](u)\n${'[^x'.repeat(count)} %% ${'x'.repeat(count)}\n`
    return Math.min(...[0, 1, 2].map(() => {
      const start = performance.now()
      render(source)
      return performance.now() - start
    }))
  }
  time(16000)
  // Four times the length: about 4 when linear, 16 when each label looks again.
  expect(time(64000) / time(16000)).toBeLessThan(10)
})

it('holds no source once the state is released', () => {
  render('![a %% b](u)\n')
  const state = acquireInlineState()
  expect(Object.values(state.images).filter((value) => typeof value === 'string' && value !== '')).toEqual([])
  releaseInlineState(state)
})
