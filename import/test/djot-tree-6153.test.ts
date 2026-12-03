// carve-js#6153: the tree built from djot.js events equals the tree of djot.js `parse`, which stays the oracle.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from '@djot/djot'
import { describe, expect, it } from 'vitest'
import { parseDjot } from '../src/djot-tree.ts'
import '../src/hub.ts'

const FIXTURES = join(import.meta.dirname, '../fixtures')

function outcome(run: () => unknown): unknown {
  try { return run() } catch (error) { return String(error) }
}

function expectSameTree(input: string): void {
  for (const sourcePositions of [false, true]) {
    const expected = outcome(() => parse(input, { sourcePositions }))
    expect(outcome(() => parseDjot(input, { sourcePositions })), input).toStrictEqual(expected)
  }
}

/** The Djot input of each case: a fence, the source, a `.` or `!` line, the output, a fence. */
function fixtureInputs(text: string): string[] {
  return [...text.matchAll(/^(`{3,})[^\n]*\n([\s\S]*?)^[.!]\n[\s\S]*?^\1$/gmu)].map(match => match[2]!)
}

const UNITS = ['# h\n\n', '# h\n', '## h\n\n', '# h!\n\n', '# h-1\n\n', '#\n\n', '# s\n\n', '# s-1\n\n', '# constructor\n\n',
  '# __proto__\n\n', '{#h-2}\n# h\n\n', '{#h .c}\n## x _h_ `h`\n\n', '{.c k="a  b"}\n{.d}\n# h\n\n', '{#h-1 .c}\np\n\n',
  'a [b]{#h-3 .x}\n\n',
  '> # h\n> t\n\n', '> {#q .c}\n> # h\n\n', '- # h\n\n  t\n- u\n\n', '[^n]: # h\n\n  t\n\n',
  'see[^n] and [h][] and [x][h]\n\n',
  '[h]: /url\n\n', '{.r}\n[r]: /a\n  b\n\n', 'w{.a} x y{.b #h} {.z}\n\n', '{.e}a *b*{.c}{.d} _c_{k=v}\n\n', ': term\n\n  text\n\n: b\n\n',
  '- [x] a\n- [ ] b\n\n', 'iv. a\nv. b\n\n', 'XC) a\n\n', '(c) a\n(d) b\n\n', 'B. a\n\n', '3) a\n\n\n   b\n4) c\n\n',
  '| a | b |\n|:--|--:|\n| c | d |\n|:-:|---|\n| e | f |\n\n^ cap _x_\n\n', '{.t}\n| a |\n^ one\n\n', '^ lone\n\n',
  '``` js\na\\ b\n```\n\n', '``` =html\n<b>\n```\n\n', '`a`{=html} `` `b` `` $`x` $$`y`\n\n', '<http://a.b> <c@d.e> ![i _j_](/k) [l](m\nn)\n\n',
  '"q" \'r\' ... -- --- :sym: {=m=} {+i+} {-d-} H~2~ x^2^\n\n', 'a\\ b \\* c\\\nd\ne\n\n', '::: box\n# h\n\n:::\n\n', '{.hr}\n* * *\n\n',
  '[a\\*b :s:][] ![h][] [*h*][]\n\n']

function generator(seed: number): (size: number) => number {
  return size => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff
    return (seed >>> 8) % size
  }
}

describe('the Djot tree', () => {
  it('equals the djot.js tree on the djot.js fixtures', () => {
    const inputs = readdirSync(FIXTURES).filter(name => name.endsWith('.test'))
      .flatMap(name => fixtureInputs(readFileSync(join(FIXTURES, name), 'utf8')))
    expect(inputs.length).toBeGreaterThan(200)
    for (const input of inputs) expectSameTree(input)
  })

  it('equals the djot.js tree on generated documents', () => {
    const next = generator(6153)
    for (let document = 0; document < 1500; document++) {
      expectSameTree(Array.from({ length: 1 + next(9) }, () => UNITS[next(UNITS.length)]!).join(''))
    }
  })

  it('numbers headings with the same text as djot.js does', () => {
    expectSameTree('# h\n\n{#h-7}\np\n\n'.repeat(40) + '# h!\n\n#\n\n'.repeat(40))
  })

  it('looks up a constant number of ids for each repeated heading', () => {
    const ids = parseDjot('# h\n\n'.repeat(50_000)).children.map(section => section.autoAttributes?.['id'])
    expect(ids.slice(0, 3)).toEqual(['h', 'h-1', 'h-2'])
    expect(ids.at(-1)).toBe('h-49999')
  }, 20_000)
})
