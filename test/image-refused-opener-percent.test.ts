// C2-I-024, C2-I-074: the leftmost `%%` that stands in no image once each is read as text is a comment, and the content
// is read again, so an opener may form an image that a later `%%` stands in (the ruling on carve#8616).
import { expect, it } from 'vitest'
import { render } from '../src/index.ts'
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
  // The first comment changes the label in front of the second.
  ['^[![[^][^ %%\n%%][^](v)][^](u)', '^[<img src="v" alt="[^][^ %%\n%%][^">][^](u)'],
])('reads the percent signs of %j', (source, html) => {
  expect(render(`${source}\n`)).toBe(`<p>${html}</p>`)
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
