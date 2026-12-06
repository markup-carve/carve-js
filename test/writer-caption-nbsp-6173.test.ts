import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

it('C2-W-124: reports the lost caption div without reporting its surviving paragraph', () => {
  const html = '<figure><img src="i" alt="x"><figcaption><div>&nbsp;</div></figcaption></figure>'
  const result = importDocument(html, { from: 'html' })
  expect(result.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)).toEqual([
    'structure-unspellable /children/0/caption/children/0',
  ])
})
