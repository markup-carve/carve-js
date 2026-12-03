import { describe, expect, it } from 'vitest'
import { validateTree } from '../public/index.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'

const definition: ExtensionDefinition = {
  name: 'x.y', version: '1', props: {}, slots: { body: { kind: 'block', optional: true } },
}

describe('extension slots named like an inherited name (carve-js#6166)', () => {
  it.each(['constructor', 'other'])('refuses the undeclared slot %s', slot => {
    const paragraph = { type: 'paragraph', children: [{ type: 'text', value: 's' }] }
    const tree = { type: 'document', astVersion: '2.0', extensions: [{ name: 'x.y', version: '1', required: false, slots: [slot] }],
      children: [{ type: 'block_extension', name: 'x.y', version: '1', children: [], slots: { [slot]: [paragraph] }, fallback: [paragraph] }] }
    expect(() => { validateTree(tree, { extensions: [definition] }) }).toThrow(`/children/0/slots/${slot}: unknown extension slot`)
  })
})
