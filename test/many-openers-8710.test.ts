// C2-I-074: a note with an image reads the same behind any number of images that stay open (carve#8710).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'
import { readsPerCharacter } from './support/reads.ts'

const NOTE_IN_IMAGE = '![^[ %% ]\n![[^x][[ %% ]](u)]\n'
const count = (html: string, part: string): number => html.split(part).length - 1

describe('a note with an image behind images that stay open', () => {
  // C2-I-118: each repetition leaves one image open, so the last bracket of number 198 finds no room.
  it.each([[1, 1], [50, 50], [90, 90], [150, 150], [197, 197], [198, 197]])('%i times', (times, notes) => {
    const html = render(NOTE_IN_IMAGE.repeat(times))
    expect(count(html, 'role="doc-noteref"')).toBe(notes)
    expect(count(html, '<img src="u" alt="[^x][[ %% ]">')).toBe(notes)
    for (let note = 1; note <= notes; note++) {
      expect(html).toContain(`![<a id="fnref${note}" href="#fn${note}" role="doc-noteref"><sup>${note}</sup></a>`)
    }
  })

  it('leaves the image behind them its alt text', () => {
    expect(render(`${NOTE_IN_IMAGE.repeat(150)}![a %% b](v)\n`)).toContain('<img src="v" alt="a %% b">')
  })

  // A delimiter that stays open in each repetition takes room and may close behind the line.
  it.each(['*x', '/y', '{*x'])('leaves the image behind them behind %j on each line', (mark) => {
    const html = render(`${NOTE_IN_IMAGE.trimEnd()}${mark}\n`.repeat(135) + '![a %% b](v)\n')
    expect(count(html, '<img ')).toBe(136)
    expect(html).toContain('<img src="v" alt="a %% b">')
  })

  // With more room than the pass that read the rest had, the extension opens and its closer takes no link tail.
  it('learns nothing from a pass that found no room where there is more', () => {
    const line = `x ${'['.repeat(195)}![ %% [\n![x %% [\n[ :n[x](]]](u))\n`
    const alone = render(line).trim()
    expect(render(`${'x ![ %% ]\ny ]\n'.repeat(40)}${line}`).trim().endsWith(alone.slice('<p>'.length))).toBe(true)
  })

  // Three brackets stay open in each, and an image in the note takes four more until the line is settled.
  it('finds a note that had no room in the passes in front', () => {
    const html = render('[[![^[![[^x][[ %% ]](u)]\n %% ]\n'.repeat(60))
    expect(count(html, '<img src="u" alt="[^x][[ %% ]">')).toBe(60)
  })

  it('reads them a bounded number of times', () => {
    expect(readsPerCharacter(NOTE_IN_IMAGE.repeat(4000))).toBeLessThan(40)
  })
})
