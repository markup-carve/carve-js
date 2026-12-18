import { describe, expect, it } from 'vitest'
import { carveToHtml } from '../../build/engine-0.1/index.js'
import { render } from '../../src/index.ts'
import { needsAttention, upgrade } from '../src/index.ts'

describe('U-111 keeps failed wrapped references verbatim', () => {
  it.each([
    [
      '884, folded definition and unresolved sibling',
      '[*x*\ny][]\n\n[*x* y]: /u\n\n[*z*\nw][missing]\n',
      '!`[*x*\ny][]`\n\n[*x* y]: /u\n\n[\\*z\\*\nw][missing]\n',
    ],
    ['887, collapsed abbreviation', '*[y]: z\n\n[*x*\ny][]\n', '*[y]: z\n\n!`[*x*\ny][]`\n'],
    ['887, explicit abbreviation', '*[y]: z\n\n[x][y\nq]\n', '*[y]: z\n\n!`[x][y\nq]`\n'],
    ['adjacent code', '*[y]: z\n\n[--option][y\nq]`z`\n', '*[y]: z\n\n!`[--option][y\nq]`{% %}`z`\n'],
    ['quote continuation', '*[y]: z\n\n> a\n+\n[x][y\nq]\n', '*[y]: z\n\n> a\n>\n> !`[x][y\n> q]`\n'],
    ['comment', '*[y]: z\n\n[a %% c][y\nq]\n', '*[y]: z\n\n!`[a %% c][y\nq]`\n'],
    [
      'heading link beside a failed reference',
      '# a b\n\n[a\nb][]\n\n*[y]: z\n\n[x][y\nq]\n',
      '# a b\n\n[a\nb][]\n\n*[y]: z\n\n!`[x][y\nq]`\n',
    ],
    ['quoted code', '*[y]: z\n\n> [`x`][y\n> q]\n', '*[y]: z\n\n> !``[`x`][y\n> q]``\n'],
  ])('%s', (_name, source, output) => {
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(result.output).toBe(output)
    expect(needsAttention(result)).toBe(false)
    expect(render(output)).toBe(carveToHtml(source))
  })

  it.each(['[x][y\nq]`z`', '[--option][y\nq]'])('keeps ordinary escapes on unrelated retries for %j', (ref) => {
    const source = `[a %% c] d\n\n${ref}\n`
    const result = upgrade(source)
    expect(result.check).toBe('pass')
    expect(needsAttention(result)).toBe(false)
    expect(render(result.output)).toBe(carveToHtml(source))
  })
})
