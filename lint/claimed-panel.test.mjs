import { expect, it } from 'vitest'
import { imgFence, mathBlock } from '../public/extensions.ts'
import { lint } from './lint.ts'

it('counts and checks a captioned extension panel just once (carve#8391)', () => {
  for (const [name, bundle] of [['img', imgFence()], ['math', mathBlock()]]) {
    const source = ':::figure\n```' + name + '\n```\n^ #\n:::'
    const options = { extensions: bundle.extensions }
    expect(lint(source, options)).toMatchObject([{ code: 'figure-group-panel-number', path: '/children/0/children/0',
      range: { startOffset: 10, endOffset: source.length - 4 } }])
    expect(lint(source.replace('#', 'Caption'), options)).toEqual([])
    expect(lint(source.replace('^ #\n', ''), options)).toMatchObject([{ code: 'figure-group-empty' }])
  }
})
