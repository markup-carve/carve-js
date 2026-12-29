import { expect, it } from 'vitest'
import { formatWithDiagnostics, writeWithDiagnostics } from '../src/index.ts'
import { importDocument } from '../import/src/index.ts'

const TICKET = `<p>^ –*[^f]<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a>
- [x] word%% c
&gt; word<span id="i">s</span>–<em>i</em><sub>s</sub><span class="mention"><strong>@uword</strong></span>*<mark>m</mark>
&gt; <strong>b</strong>_e_<sub>s</sub><a href="https://a.b">https://a.b</a>
^ <span id="i">s</span>%% c</p>
<table>
  <thead>
    <tr><th scope="col">a</th><th scope="col">b</th></tr>
  </thead>
  <tbody>
    <tr><td>*<a href="u">l</a></td><td>x</td></tr>
  </tbody>
</table>
<p>term
:</p>
<section role="doc-endnotes" aria-label="Footnotes">
  <hr>
  <ol>
    <li id="fn1">
      <p>note<a href="#fnref1" role="doc-backlink" aria-label="Back to reference">↩</a></p>
    </li>
  </ol>
</section>
`

const MENTION = '<span class="mention"><strong>@u</strong></span>'
const TAG = '<span class="tag"><strong>#u</strong></span>'

// C2-I-047, C2-W-088: a mark behind the last character of a name cannot open, so it is no potential opener.
it.each([
  ['the ticket document', TICKET, `\\^ –\\*\\[^f][^1]
- \\[x] word%% c
> word[s]{#i}–/i/{,s,}@uword*{=m=}
> *b*\\_e_{,s,}[https://a.b](https://a.b)
\\^ [s]{#i}%% c

|= a |= b |
| *[l](u) | x |

term
:

[^1]: note
`],
  ['a slash behind a mention', `<p>/x ${MENTION}/<mark>m</mark></p>`, '\\/x @u/{=m=}\n'],
  ['a star behind a tag', `<p>*x ${TAG}*<mark>m</mark></p>`, '\\*x #u*{=m=}\n'],
  ['a star between a mention and code', `<p>*x ${MENTION}*<code>m</code></p>`, '\\*x @u*`m`\n'],
  // A closing mark is no word character, so the star behind it can open and keeps its backslash.
  ['a star behind emphasis', '<p>*x <em>c</em>*<mark>m</mark></p>', '\\*x /c/\\*{=m=}\n'],
])('escapes no mark that a name keeps from opening: %s', (_name, html, expected) => {
  const imported = importDocument(html, { from: 'html' })
  expect(imported.source).toBe(expected)
  expect(imported.diagnostics).toEqual([])
  expect(formatWithDiagnostics(imported.source).source).toBe(imported.source)
})

it.each([
  ['\\*x @u*{=m=}\n'],
  ['\\*x HTML*{=m=}\n\n*[HTML]: Hyper\n'],
])('keeps the bare mark behind a name in %j', (source) => {
  expect(formatWithDiagnostics(source).source).toBe(source)
})

const NO_NAME = '<span class="mention"><strong>@9</strong></span>'

// C2-W-117: each name that does not read back has its own report, also behind the first one.
it.each([
  ['two strings that are no name', `<p>${NO_NAME}<code>m</code>/x ${NO_NAME}/*</p>`, '@9`m`\\/x @9\\/*\n', [0, 3]],
  ['a star behind a string that is no name', `<p>*x ${NO_NAME}*<mark>m</mark></p>`, '\\*x @9\\*{=m=}\n', [1]],
  ['names behind text and behind each other', `<p>x${MENTION} ${MENTION}${TAG}</p>`, 'x@u @u#u\n', [1, 4]],
  ['the lost one of two equal names', `<p>${MENTION} ${NO_NAME} x${MENTION}</p>`, '@u @9 x@u\n', [2, 4]],
  ['an extension behind text, not the equal one behind it', '<p>x<span class="ext-u">u</span> <span class="ext-u">u</span></p>',
    'x:u[u] :u[u]\n', [1]],
])('reports every name that cannot be spelled: %s', (_name, html, expected, places) => {
  const imported = importDocument(html, { from: 'html' })
  expect(imported.source).toBe(expected)
  expect(imported.diagnostics.map(({ code, path }) => [code, path]))
    .toEqual(places.map((at) => ['structure-unspellable', `/children/0/children/${at}`]))
})

// The quote reads back as a closing one, which the loss behind it does not hide.
it('reports a quote that reads back as another kind behind a name', () => {
  const quote = { type: 'smart_punctuation', kind: 'left_double_quote', glyph: '“', source: '"' } as const
  const { diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [
    { type: 'text', value: '*' }, { type: 'mention', target: 'u', kind: 'user' }, { type: 'text', value: '*' }, quote,
    { type: 'text', value: '- ' }, { type: 'mention', target: '9', kind: 'user' },
  ] }] })
  expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ['field-unspellable', '/children/0/children/3/kind'], ['structure-unspellable', '/children/0/children/5'],
  ])
})

// The value of the comment shows as text and looks like the name behind it, which the source still holds.
it('reports the lost one of two equal names behind text that looks like them', () => {
  const tag = { type: 'tag', name: 'u' } as const
  const { source, diagnostics } = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'comment', form: 'braced', value: '%}u' }] },
    { type: 'paragraph', children: [{ ...tag }, { ...tag }] },
  ] })
  expect(source).toBe('{% %}u %}\n\n#u#u\n')
  expect(diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/value', '/children/1/children/1'])
})
