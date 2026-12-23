import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/index.ts'
import { plusFree } from '../src/plus-free.ts'

const DROPPED = new Set(['pos', 'segments', 'srcByteLength'])
const tree = (source: string): string =>
  JSON.stringify(parse(source), (key: string, value: unknown) => DROPPED.has(key) ? undefined : value)

describe('C2-B-245: a task box below a marker-line plus is the box of the item (carve#8586)', () => {
  it('reads the merged line as the marker line', () => {
    const item = '<ul class="task-list">\n  <li class="task" style="list-style: none"><input type="checkbox" disabled aria-label="x"> x</li>\n</ul>'
    expect(render('- +\n[ ] x\n')).toBe(item)
    expect(tree('> - +\n[ ] x\n')).toBe(tree('> - [ ] x\n'))
    expect(tree('- +\n[x] foo\n\n[x]: /u\n')).toBe(tree('- [x] foo\n\n[x]: /u\n'))
  })

  it('leaves a second box and a box behind two spaces text', () => {
    expect(tree('- [ ] +\n[x] y\n')).toBe(tree('- [ ] [x] y\n'))
    expect(render('-  +\n[ ] x\n')).toBe('<ul>\n  <li>[ ] x</li>\n</ul>')
  })

  it('has the tree of the plus-free form for every host, target and line below', () => {
    const hosts = ['- +', '* +', '1. +', 'a) +', '-{.c} +', '-  +', '- [ ] +', '> - +', '- - +', '- 1. +', '- a\n- +', ': a\n\n- +', '- > - +']
    const targets = ['[ ] x', '[X] x', '[-] x', '[x]', '[ ] ', '[ ]  x', '[ ] [x] y', '[ ] - y', '[ ] > q', '[ ] = h', '[ ] ```\ncode\n```',
      '[ ] | a |', '[y] x', '[ ](u)', '[ ]{.c} x', '[ ] +', '[ ] {.c}', '[ ] ::: note\nb\n:::', '[ ] %% c']
    const below = ['', 'lazy\n', '\nout\n', '  in\n', '\n  in\n', '- next\n', '- [ ] next\n', '+\nmore\n', '^ cap\n']
    const wrong: string[] = []
    for (const host of hosts) for (const target of targets) for (const end of below) {
      const source = `${host}\n${target}\n${end}`
      if (tree(source) !== tree(plusFree(source))) wrong.push(source)
    }
    expect(wrong).toEqual([])
  })
})
