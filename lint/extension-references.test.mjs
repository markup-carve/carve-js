import { expect, it } from 'vitest'
import { details, spoiler } from '../public/extensions.ts'
import { lint, parse } from '../src/index.ts'

it('checks the active destination without resolving the inactive slot (carve#8388)', () => {
  const options = { extensions: [...details().extensions, ...spoiler().extensions] }
  for (const [prefix, field] of [['', 'href'], ['!', 'src']]) {
    const body = prefix + '[k]'
    const definition = '\n[k]: u "Tip"'
    const source = ':::details\n' + body + '\n:::' + definition
    const node = parse(source, options).children[0]
    const slot = node.slots.body[0].children[0]
    expect(slot).not.toHaveProperty(field)
    expect(slot).not.toHaveProperty('tooltip')
    expect(node.fallback[0].children[0]).toMatchObject({ [field]: 'u', tooltip: 'Tip' })
    expect(lint(source, options)).toEqual([])
    expect(lint(':spoiler[' + body + ']\n' + definition, options)).toEqual([])
    expect(lint(source.slice(0, -definition.length).replace('[k]', '[x][k]'), options).map(entry => entry.code)).toEqual(['unresolved-reference-link'])
  }
})
