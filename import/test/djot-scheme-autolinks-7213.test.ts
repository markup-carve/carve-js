import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('keeps the explicit scheme of Djot autolinks containing an address (carve#7213)', () => {
  for (const address of ['mailto:x@y', 'http://u@x/y', 'https://u@x/y', 'tel:a@b', 'foo:a@b']) {
    const source = `<${address}>`
    for (const input of [source, `before ${source} after`, `> ${source}`, `- ${source}`, `| ${source} |`]) {
      const imported = importDocument(input, { from: 'djot' })
      expect(imported.source, input).toContain(source)
      expect(render(imported.source), input).toContain(`href="${address}"`)
    }
  }
  const bare = importDocument('<x@y>', { from: 'djot' })
  expect(bare.source).toBe('[x@y](mailto:x@y)\n')
  expect(render(bare.source)).toBe('<p><a href="mailto:x@y">x@y</a></p>')
  const unspellable = importDocument('<mailto:a^b@c>', { from: 'djot' })
  expect(unspellable.source).toBe('[mailto:a^b@c](mailto:a^b@c)\n')
  expect(render(unspellable.source)).toBe('<p><a href="mailto:a^b@c">mailto:a^b@c</a></p>')
})
