// C2-N-092: a copied claim reads with the definitions of the file that holds the snippet definition (carve#8721).
import { describe, expect, it } from 'vitest'
import { type ExtensionBundle, citations, mermaid, wikilinks } from '../public/extensions.ts'
import { renderWithDiagnostics } from '../src/index.ts'

const BUNDLES: readonly ExtensionBundle[] = [mermaid(), wikilinks(), citations()]
const FENCE = '```mermaid\ng\n```\n^ Cap '

function captions(main: string, files: Record<string, string>): string[] {
  const { html } = renderWithDiagnostics(main, {
    extensions: BUNDLES.flatMap((entry) => entry.extensions),
    renderers: Object.assign({}, ...BUNDLES.map((entry) => entry.renderers)) as ExtensionBundle['renderers'],
    includes: { resolver: ({ path }) => files[path] === undefined ? { error: 'not-found' } : { text: files[path], id: path } },
  })
  return html.match(/<figcaption>.*<\/figcaption>/gu) ?? []
}

describe('a copied wiki link of an included file', () => {
  const CLAIM = ':wiki[P|[x][r] ABC]'
  const child = `{$s}: ${CLAIM}\n\n[r]: /child\n\n*[ABC]: Child\n`

  it('takes the definitions of that file', () => {
    expect(captions(`{{ child.crv }}\n\n${FENCE}{{ $s }}\n`, { 'child.crv': child }))
      .toEqual(['<figcaption>Cap <span class="ext-wiki">P|<a href="/child">x</a> <abbr title="Child">ABC</abbr></span></figcaption>'])
  })

  // The last caption of each layout is the claim written in place, in the file that holds the snippet definition.
  const place = `\n${FENCE}${CLAIM}\n`
  const use = `\n${FENCE}{{ $s }}\n`
  it.each<[string, string, Record<string, string>]>([
    ['its own definitions over those around it', `[r]: /root\n\n*[ABC]: Root\n\n{{ c }}\n${use}`, { c: child + place }],
    ['the definitions of the files around it', `[r]: /root\n\n*[ABC]: Root\n\n{{ c }}\n${use}`, { c: `{$s}: ${CLAIM}\n${place}` }],
    ['two levels', `*[ABC]: Root\n\n{{ b }}\n${use}`, { b: '[r]: /b\n\n{{ c }}\n', c: `{$s}: ${CLAIM}\n${place}` }],
    ['nothing of a file it includes', `{{ c }}\n${use}`, { c: `{$s}: ${CLAIM}\n\n{{ d }}\n${place}`, d: '[r]: /d\n\n*[ABC]: D\n' }],
    ['nothing of a file beside it', `{{ d }}\n\n{{ c }}\n${use}`, { c: `{$s}: ${CLAIM}\n${place}`, d: '[r]: /d\n\n*[ABC]: D\n' }],
    ['a quoted include', `> {{ c }}\n${use}`, { c: child + place }],
    ['a use in another file', '{{ c }}\n\n{{ d }}\n', { c: child + place, d: `*[ABC]: D\n${use}` }],
  ])('reads %s', (_name, main, files) => {
    const found = captions(main, files)
    expect(found).toHaveLength(2)
    expect(found[0]).toBe(found[1])
  })
})
