import { expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

it('does not use BBCode dimensions as alt text (carve-js#5818, 0.1 test/bbcode-migrate.test.ts)', () => {
  const result = importDocument('[img=100x50]a.png[/img]', { from: 'bbcode' })
  expect(result.source).toBe('![](a.png)\n')
  expect(render(result.source)).toBe('<img src="a.png" alt="">')
  expect(importDocument('[img=100X50]a.png[/img]', { from: 'bbcode' }).source).toBe('![](a.png)\n')
  for (const alt of ['100x', 'x50', '100x50a']) {
    expect(importDocument(`[img=${alt}]a.png[/img]`, { from: 'bbcode' }).source).toBe(`![${alt}](a.png)\n`)
  }
  expect(importDocument('[img=cover]a.png[/img]', { from: 'bbcode' }).source).toBe('![cover](a.png)\n')
})
