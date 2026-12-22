import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it('only skips ordinary spaces after cell alignment marks (#6686)', () => {
  for (const header of ['', '=']) {
    for (const mark of ['>', '<', '~', '?v', '>^', '~~']) {
      const prefix = '{' + mark + '\t}'
      expect(render('|' + header + prefix + '|')).toContain(prefix.replace('>', '&gt;').replace('<', '&lt;'))
      expect(render('|' + header + '{' + mark + ' }|')).not.toContain('{')
    }
  }
})
