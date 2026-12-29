import { expect, it } from 'vitest'
import { formatWithDiagnostics } from '../src/index.ts'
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

// C2-I-090: no name forms behind a word character, so the marks behind such a name keep what the repair gives them.
it.each([
  ['behind text', `<p>*x${MENTION}*<a href="u">l</a></p>`, '\\*x@u*[l](u)\n', ['structure-unspellable']],
  ['behind another name, before a highlight', `<p>${MENTION}${MENTION}*<mark>{</mark></p>`, '@u@u\\*{=\\{=}\n', ['structure-unspellable']],
  ['behind a name with an attribute', `<p>*x <span class="mention" id="q"><strong>@u</strong></span>${MENTION}*<code>m</code></p>`,
    '\\*x @u@u*`m`\n', ['field-unspellable']],
  ['behind a string that is no name', `<p>*${TAG}<span class="tag"><strong>#-</strong></span>*/*\n*</p>`,
    '\\*#u#-\\*/*\n*\n', ['structure-unspellable']],
  ['inside an emphasis', `<p><em>${MENTION}${TAG}/${TAG}</em></p>`, '/@u#u\\/#u/\n', ['structure-unspellable']],
])('keeps the text beside a name that cannot be spelled: %s', (_name, html, expected, codes) => {
  const imported = importDocument(html, { from: 'html' })
  expect(imported.source).toBe(expected)
  expect(imported.diagnostics.map(({ code }) => code)).toEqual(codes)
})
