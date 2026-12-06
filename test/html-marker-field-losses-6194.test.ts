import { expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'

it('C2-W-011: reports every unspellable field of marker-owned HTML nodes', () => {
  const cases: [string, string][] = [
    ['<dl><dt lang="de" title="t">a</dt><dd>b</dd></dl>', '/children/0/children/0'],
    ['<dl><dt>a</dt><dd lang="de" title="t">b</dd></dl>', '/children/0/children/1'],
    ['<figure><img src="i" alt="x"><figcaption lang="de" title="t">c</figcaption></figure>', '/children/0/caption'],
  ]
  for (const [html, path] of cases) {
    const result = importDocument(html, { from: 'html' })
    const losses = result.diagnostics.filter(entry => entry.code === 'field-unspellable').map(entry => entry.path)
    expect(losses.sort()).toEqual([`${path}/attrs`, `${path}/lang`].sort())
  }
})
