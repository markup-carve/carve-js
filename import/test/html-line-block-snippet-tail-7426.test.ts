import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const OPEN = '<div class="line-block" data-carve-line-block="">'

function imported(stanza: string, rawHtml = false): { source: string, codes: string[] } {
  const { source, diagnostics } = importDocument(`${OPEN}<p>${stanza}</p></div>`, { from: 'html', rawHtml })
  return { source, codes: diagnostics.map(entry => entry.code) }
}

it('carve#7426: keeps a snippet use that a dropped element carries after the last <br>', () => {
  expect(imported('z<br><wbr data-carve-snippet="1:inline:$x">')).toEqual({ source: '::: |\nz\n{{ $x }}\n:::\n', codes: [] })
})

it.each(['wbr', 'meta', 'input', 'script', 'object', 'svg', 'span', 'em', 'a', 'button'])(
  'keeps the snippet use of a trailing <%s> among dropped nodes', name => {
    const use = `<${name} data-carve-snippet="1:inline:$x">`
    const close = ['wbr', 'meta', 'input'].includes(name) ? '' : `</${name}>`
    for (const [before, after] of [['', ''], [' ', ' '], ['<!--c-->', ''], ['', '<!--c-->'], ['<wbr>', '<wbr>']]) {
      const { source } = imported(`z<br>${before}${use}${close}${after}`)
      expect(source.split('{{ $x }}'), `${before}${use}${after}`).toHaveLength(2)
      expect(source.startsWith('::: |\nz\n'), source).toBe(true)
    }
  })

it('reads a refused snippet carrier by its element, so the break is the last one', () => {
  expect(imported('z<br><wbr data-carve-snippet="x">')).toEqual({
    source: '::: |\nz\\\n:::\n', codes: ['import-carrier-ignored', 'import-element-dropped'],
  })
})

it('reports a dropped tail once, after its <br>', () => {
  expect(imported('z<br onclick="x"><wbr><!--c-->').codes)
    .toEqual(['import-attribute-dropped', 'import-element-dropped', 'import-element-dropped'])
})

it('keeps the hard break before an element that imports to nothing', () => {
  expect(imported('z<br><b></b>').source).toBe('::: |\nz\\\n:::\n')
})
