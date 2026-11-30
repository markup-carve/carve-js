// Ports of the 0.1 GFM import assertions behind carve#7038, #7039, #7051, #7052, #7056 and #7058.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { format, render } from '../../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source
const html = (input: string): string => render(fromGfm(input), { sections: false })

// 0.1.17 test/fixtures/markdown-underscore-strike.json, with `<s>` read as `<del>` (C2-M-044). Rows 18, 27 and 35 are
// shortcut and collapsed references whose label holds a strike, a writer cause of their own.
const UNDERSCORE_STRIKE: [string, string][] = [
  ["~a~_b_~\n", "<p><del>a</del>_b_~</p>"],
  ["> ~a~_b_~\n", "<blockquote><p><del>a</del>_b_~</p></blockquote>"],
  ["- ~a~_b_~\n", "<ul><li><del>a</del>_b_~</li></ul>"],
  ["# ~a~_b_~\n", "<h1><del>a</del>_b_~</h1>"],
  ["~~a~~_b_~\n", "<p><del>a</del>_b_~</p>"],
  ["~a~__b__~\n", "<p><del>a</del>__b__~</p>"],
  ["~a~_b_\n", "<p><del>a</del>_b_</p>"],
  ["~a~ _b_~\n", "<p><del>a</del> <em>b</em>~</p>"],
  ["~a~*b*~\n", "<p><del>a</del><em>b</em>~</p>"],
  ["~a~_b_ ~\n", "<p><del>a</del>_b_ ~</p>"],
  ["~a~_b_~c\n", "<p><del>a</del>_b_~c</p>"],
  ["_a_~b~\n", "<p>_a_<del>b</del></p>"],
  ["_a_~b\n", "<p>_a_~b</p>"],
  ["~_b_~\n", "<p><del><em>b</em></del></p>"],
  ["~ _b_ ~\n", "<p>~ <em>b</em> ~</p>"],
  ["`~a~_b_~`\n", "<p><code>~a~_b_~</code></p>"],
  ["[~a~_b_~](/u)\n", "<p><a href=\"/u\"><del>a</del>_b_~</a></p>"],
  ["[~a~_b_~][r]\n\n[r]: /u\n", "<p><a href=\"/u\"><del>a</del>_b_~</a></p>"],
  ["a~x~_b_~\n", "<p>a<del>x</del>_b_~</p>"],
  ["~a~_b_~\n\n~c~d~\n", "<p><del>a</del>_b_~</p><p><del>c</del>d~</p>"],
  ["é~a~_b_~\n", "<p>é<del>a</del>_b_~</p>"],
  ["~😀~_b_~\n", "<p><del>😀</del><em>b</em>~</p>"],
  ["\\~a~_b_~\n", "<p>~a~_b_~</p>"],
  ["see ![~a~_b_~](/i)\n", "<p>see <img src=\"/i\" alt=\"a_b_~\"></p>"],
  ["_x b_~c d_~e\n", "<p>_x b_~c d_~e</p>"],
  ["_x b_~c d_~e f_~g\n", "<p>_x b_~c d_~e f_~g</p>"],
  ["_x b\\_~c d_~e\n", "<p>_x b_~c d_~e</p>"],
  ["`_x b_~c d_~e`\n", "<p><code>_x b_~c d_~e</code></p>"],
  ["_x b_~ c d_~ e\n", "<p><em>x b</em>~ c d_~ e</p>"],
  ["_x b_~c d._~e\n", "<p>_x b_~c d._~e</p>"],
  ["_x b_~c d!_~e\n", "<p>_x b_~c d!_~e</p>"],
  ["[a_~b]\n\n[a_~b]: /1\n[a\\_~b]: /2\n", "<p><a href=\"/1\">a_~b</a></p>"],
]

describe('carve#7058: cmark-gfm reads `*` and `_` flanks past `~`', () => {
  it.each(UNDERSCORE_STRIKE)('keeps native underscore flanks beside strikes: %j', (input, expected) => {
    // The 0.1 test drops heading ids and folds the whitespace between tags on both sides.
    const folded = (value: string): string => value.replace(/ id="[^"]*"/gu, '').replace(/>\s+</gu, '><')
    expect(folded(html(input))).toBe(folded(expected))
  })

  it('keeps asterisks literal when strike delimiters change their flanks', () => {
    // 0.1.17 test/markdown-underscore-strike.test.ts
    expect(fromGfm('a~~*~~ b*\n')).toBe('a\\~\\~\\*~~ b*\n')
    expect(html('a~~*~~ b*\n')).toBe('<p>a~~*~~ b*</p>')
    expect(fromGfm('x ~ y foo_bar\n')).toBe('x ~ y foo_bar\n')
  })
})

describe('carve#7056: a typed frontmatter opener', () => {
  // 0.1.17 test/the-markdown-importer-writes-a-canonical-frontmatter-opener.test.ts and -closer.test.ts
  it.each([
    ['---toml\ntitle = "Hi"\n---\n\nBody.\n', '---toml\ntitle = "Hi"\n---\n\nBody.\n'],
    ['--- toml\ntitle = "Hi"\n---\n\nBody.\n', '---toml\ntitle = "Hi"\n---\n\nBody.\n'],
    ['--- toml\ntitle = "Hi"\n--- \t\nBody\n', '---toml\ntitle = "Hi"\n---\n\nBody\n'],
    ['---yaml\ntitle: Hi\n--- \nBody\n', '---\ntitle: Hi\n---\n\nBody\n'],
    ['--- yaml\ntitle: a **bold** value\n---\n\nBody.\n', '---\ntitle: a **bold** value\n---\n\nBody.\n'],
  ])('imports %j as frontmatter', (input, expected) => {
    expect(fromGfm(input)).toBe(expected)
    expect(format(expected)).toBe(expected)
    expect(render(expected)).toBe(expected.endsWith('Body\n') ? '<p>Body</p>' : '<p>Body.</p>')
  })

  it('leaves an unclosed typed opener and a fence pair alone', () => {
    expect(fromGfm('---toml\n')).toBe('-\\--toml\n')
    expect(html('---\n--- \t\n')).toBe('<hr>\n<hr>')
  })
})

describe('carve#7051: a backtick of a cell title', () => {
  it('keeps the next cell', () => {
    // carve-rs 0.1.14 tests/fixtures/markdown-native-destinations.json row 105
    const source = fromGfm('| [a](/x "t`") | `b` |\n|---|---|\n')
    expect(source).toBe('|= [a](/x "t\\`") |= `b` |\n')
    expect(render(source)).toContain('<th scope="col"><a href="/x" title="t`">a</a></th><th scope="col"><code>b</code></th>')
  })
})

describe('carve#7052: footnote-shaped image alt text', () => {
  it('keeps the authored text', () => {
    // 0.1.17 test/image-alt-escapes.test.ts, "keeps authored footnote text in an image scalar"
    expect(html('![x [^a|b]][i]\n\n[i]: /i\n[^a|b]: Note.\n')).toBe('<img src="/i" alt="x [^a|b]">')
    expect(html('![x [^a]](/i)\n\n[^a]: Note.\n')).toBe('<img src="/i" alt="x [^a]">')
  })
})

describe('carve#7038: a bracketed URL path', () => {
  // 0.1.18 carve-php tests/AMarkdownDestinationKeepsWhatCarveReadsLiterallyTest.php E5 and
  // tests/MarkdownImportDestinationDivergencesTest.php C5, C6 and C8
  it.each([
    ['see https://e.com/[x](y) z\n', 'see [https://e.com/\\[x\\](y)](https://e.com/%5Bx%5D(y)) z\n',
      '<p>see <a href="https://e.com/%5Bx%5D(y)">https://e.com/[x](y)</a> z</p>'],
    ['https://e.com/a](b)c\n', '[https://e.com/a\\](b)c](https://e.com/a%5D(b)c)\n',
      '<p><a href="https://e.com/a%5D(b)c">https://e.com/a](b)c</a></p>'],
    ['https://e.com/a[[b]]\n', '[https://e.com/a[[b]]](https://e.com/a%5B%5Bb%5D%5D)\n',
      '<p><a href="https://e.com/a%5B%5Bb%5D%5D">https://e.com/a[[b]]</a></p>'],
  ])('links the whole of %j', (input, source, rendered) => {
    expect(fromGfm(input)).toBe(source)
    expect(render(source)).toBe(rendered)
  })

  it('still trims trailing punctuation and keeps a URL that is link text', () => {
    expect(html('(https://e.com/a]).\n')).toBe('<p>(<a href="https://e.com/a%5D">https://e.com/a]</a>).</p>')
    expect(fromGfm('[https://e.com](/u)\n')).toBe('[https://e.com](/u)\n')
  })
})

describe('carve#7039: an autolink in link text', () => {
  it('keeps the outer link', () => {
    // 0.1.18 carve-php tests/AMarkdownDestinationKeepsWhatCarveReadsLiterallyTest.php F1
    const source = fromGfm('[x <https://e.com/a]b> y](/u)\n')
    expect(source).toBe('[x https://e.com/a\\]b y](/u)\n')
    expect(render(source)).toBe('<p><a href="/u">x https://e.com/a]b y</a></p>')
  })
})
