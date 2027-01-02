import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const read = (input: string, adapter: 'word' | 'google-docs' | 'generic') =>
  importDocument(input, { from: 'html', adapter }).source

// Structural excerpt of Word HTML published in ckeditor/ckeditor5#9879.
// https://github.com/ckeditor/ckeditor5/issues/9879
const WORD_BULLETS = `<p class="Instruct">Tasks:</p>
<p class="MsoListParagraph" style="margin-left:.5in;mso-list:l0 level1 lfo1;tab-stops:list .5in">
<!--[if !supportLists]--><span style="font-family:Symbol"><span style="mso-list:Ignore">·
<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;</span></span></span><!--[endif]-->First task.</p>
<p class="MsoListParagraph" style="margin-left:.5in;mso-list:l0 level1 lfo1">
<!--[if !supportLists]--><span style="mso-list:Ignore">·&nbsp;</span><!--[endif]-->Second task.</p>
<table><tr><td>Keep table</td></tr></table>`

// Clipboard excerpts from Word for Mac 16.79.1 and Word 365 for Windows 2502.
// https://www.reddit.com/r/MicrosoftWord/comments/1hxev4s/could_you_help_me_with_collecting_clipboard/
const WORD_MAC = `<!--StartFragment-->
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'
role=presentation><span style='white-space:pre-wrap'><![if !supportLists]><span
lang=EN-US style='mso-ansi-language:EN-US'><span style='mso-list:Ignore'>A.<span
style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]><span
lang=EN-US style='mso-ansi-language:EN-US'>List Item 1 (MS Word)<o:p></o:p></span></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;mso-add-space:auto;
text-indent:-18.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span
lang=EN-US style='mso-ansi-language:EN-US'><span style='mso-list:Ignore'>a.<span
style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]><span
lang=EN-US style='mso-ansi-language:EN-US'>List Item 1.a (MS Word)<o:p></o:p></span></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span
lang=EN-US style='mso-ansi-language:EN-US'><span style='mso-list:Ignore'>B.<span
style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]><span
lang=EN-US style='mso-ansi-language:EN-US'>List Item 2 (MS Word)<o:p></o:p></span></p>
<!--EndFragment-->`

const WORD_WINDOWS = `<!--StartFragment-->
<p class=MsoListBullet style='margin-left:.5in;mso-add-space:auto;mso-list:
l1 level1 lfo2;tab-stops:.5in'><![if !supportLists]><span style='font-family:
Symbol;mso-fareast-font-family:Symbol'><span style='mso-list:Ignore'>·<span
style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]>
The Section topic can be expanded.<o:p></o:p></p><!--EndFragment-->`

const WORD_WINDOWS_HEADING = `<!--StartFragment-->
<h3 style='mso-list:l0 level1 lfo1'><![if !supportLists]><span
style='font-family:Symbol;mso-fareast-font-family:Symbol'><span
style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;
</span></span></span><![endif]>½ cup white vinegar<o:p></o:p></h3>
<!--EndFragment-->`

// Clipboard HTML quoted by the user in an Obsidian paste discussion.
// https://forum.obsidian.md/t/copy-pasting-from-google-docs-looses-formatting-and-wraps-text-in/105199
const GOOGLE_RUNS = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-123">
<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;font-style:normal;white-space:pre-wrap;">This is a </span>
<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700;font-style:normal;white-space:pre-wrap;">normal</span>
<span style="font-weight:400;font-style:normal;white-space:pre-wrap;"> text and </span>
<span style="font-weight:400;font-style:italic;white-space:pre-wrap;">italic</span>
<span style="font-weight:400;font-style:normal;white-space:pre-wrap;"> text</span></b>`

describe('producer paste adapters (carve#6273)', () => {
  it('turns Word list paragraphs into a list, without generated markers or Mso metadata', () => {
    const source = read(WORD_BULLETS, 'word')
    expect(source).toMatch(/^-.*First task\.\n-.*Second task\./m)
    expect(source).toContain('Keep table')
    expect(source).not.toMatch(/Mso|mso-|supportLists|·/)
    expect(read(WORD_BULLETS, 'generic')).toContain('First task.')
    expect(read(WORD_BULLETS, 'generic')).not.toContain('- First task.')
  })

  it('reads published Mac and Windows Word clipboard lists', () => {
    const mac = read(WORD_MAC, 'word')
    expect(mac).toContain('List Item 1 (MS Word)')
    expect(mac).toContain('  a.')
    expect(mac).toContain('List Item 1.a (MS Word)')
    expect(mac).toContain('List Item 2 (MS Word)')
    expect(mac).not.toMatch(/Mso|mso-|supportLists/)
    expect(mac).toMatch(/^A\./m)
    expect(mac).toMatch(/^    a\./m)
    expect(mac).toMatch(/^B\./m)

    const windows = read(WORD_WINDOWS, 'word')
    expect(windows).toContain('-')
    expect(windows).toContain('The Section topic can be expanded.')
    expect(windows).not.toMatch(/Mso|mso-|supportLists|·/)

    const heading = read(WORD_WINDOWS_HEADING, 'word')
    expect(heading).toContain('½ cup white vinegar')
    expect(heading).toMatch(/^-.*===/m)
    expect(heading).not.toMatch(/mso-|supportLists|·/)
  })

  it('keeps only the styled Google Docs words bold and italic', () => {
    const source = read(GOOGLE_RUNS, 'google-docs')
    expect(source).toContain('*normal*')
    expect(source).toContain('/italic/')
    expect(source).not.toContain('*This is a ')
    expect(read(GOOGLE_RUNS, 'generic')).not.toBe(source)
    expect(read('<b id="docs-internal-guid-x">plain <span style="font-weight:700;font-style:italic">both</span></b>',
      'google-docs')).toContain('*/both/*')
    expect(read('<b>intentional</b>', 'google-docs')).toContain('*intentional*')
    expect(read('<b id="docs-internal-guid-x"><span style="font-weight:400;font-weight:700">Bold</span></b>',
      'google-docs')).toContain('*Bold*')
    const nested = importDocument('<b id="docs-internal-guid-x"><span style="font-weight:700">Bold '
      + '<span style="font-weight:400">plain</span> bold</span></b>',
    { from: 'html', adapter: 'google-docs' })
    expect(nested.tree.children).toMatchObject([{
      type: 'paragraph', children: [{ type: 'strong' }, { type: 'text', value: 'plain' }, { type: 'strong' }],
    }])
    const normalItalic = importDocument('<b id="docs-internal-guid-x"><span style="font-weight:700">Bold '
      + '<span style="font-weight:400;font-style:italic">plain italic</span> bold</span></b>',
    { from: 'html', adapter: 'google-docs' })
    expect(normalItalic.tree.children).toMatchObject([{
      type: 'paragraph', children: [{ type: 'strong' }, { type: 'emphasis' }, { type: 'strong' }],
    }])
    expect(read('<b id="docs-internal-guid-x"><span id=target lang=fr '
      + 'style="font-weight:700;color:red">Bold</span></b>', 'google-docs'))
      .toContain('*Bold*{#target :fr style="color: red"}')
  })

  it('handles nested numbered lists, sibling blocks, and list restarts', () => {
    const paragraph = (level: number, number: number, word: string, group = 1): string =>
      `<p class="MsoListParagraph" style="mso-list:l0 level${level} lfo${group}"><span style="mso-list:Ignore">${number}.</span>${word}</p>`
    const input = `<h2>Plan</h2>${paragraph(1, 1, 'One')}${paragraph(2, 1, 'Inner')}${paragraph(1, 2, 'Two')}`
      + `<p>After</p>${paragraph(1, 3, 'Three', 2)}`
    const source = read(input, 'word')
    expect(source).toContain('. One\n  . Inner\n. Two')
    expect(source).toContain('After')
    expect(source).toContain('{start=3}\n. Three')
  })

  it('keeps a Word list across comments and starts a new list at a numbering gap', () => {
    const item = (number: number, word: string): string =>
      `<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">${number}.</span>${word}</p>`
    const acrossComment = importDocument(`${item(1, 'One')}<!-- between -->${item(2, 'Two')}`,
      { from: 'html', adapter: 'word' }).tree.children
    expect(acrossComment.filter(node => node.type === 'list')).toHaveLength(1)
    const gap = read(`${item(1, 'One')}${item(3, 'Three')}`, 'word')
    expect(gap).toContain('{start=3}')
  })

  it('keeps Roman list numbers and bookmark targets in Word items', () => {
    const item = (marker: string, word: string): string =>
      `<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">${marker}</span>${word}</p>`
    const roman = read(item('I.', 'One') + item('II.', 'Two') + item('III.', 'Three'), 'word')
    expect(roman).toMatch(/^I\./m)
    expect(roman).toMatch(/^II\./m)
    expect(roman).toMatch(/^III\./m)
    const laterRoman = importDocument(item('V.', 'Five') + item('VI.', 'Six'),
      { from: 'html', adapter: 'word' })
    expect(laterRoman.tree.children).toMatchObject([{
      type: 'list', marker: { style: 'I', start: 5 },
      children: [{ type: 'list_item' }, { type: 'list_item' }],
    }])
    const nestedRoman = importDocument(item('V.', 'Five')
      + '<p style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">1.</span>Inner</p>'
      + item('VI.', 'Six'), { from: 'html', adapter: 'word' })
    expect(nestedRoman.tree.children).toMatchObject([{
      type: 'list', marker: { style: 'I', start: 5 },
      children: [{ type: 'list_item' }, { type: 'list_item' }],
    }])
    const newGroup = importDocument(item('A.', 'Alpha')
      + '<p style="mso-list:l1 level1 lfo1"><span style="mso-list:Ignore">V.</span>Five</p>'
      + '<p style="mso-list:l1 level1 lfo1"><span style="mso-list:Ignore">VI.</span>Six</p>',
    { from: 'html', adapter: 'word' })
    expect(newGroup.tree.children[1]).toMatchObject({
      type: 'list', marker: { style: 'I', start: 5 },
      children: [{ type: 'list_item' }, { type: 'list_item' }],
    })
    for (const [first, second, style] of [['I.', 'J.', 'A'], ['i.', 'j.', 'a']] as const) {
      const alphabetic = importDocument(item(first, 'First') + item(second, 'Second'),
        { from: 'html', adapter: 'word' })
      expect(alphabetic.tree.children).toMatchObject([{
        type: 'list', marker: { style, start: 9 },
        children: [{ type: 'list_item' }, { type: 'list_item' }],
      }])
    }
    const bookmark = read(item('1.', '<span id="bookmark"></span><a href="#bookmark">Jump</a>'), 'word')
    expect(bookmark).toContain('{#bookmark}')
    expect(bookmark).toContain('[Jump](#bookmark)')
  })

  it('reads parenthesized markers, closing delimiters, and alphabetic values past Z', () => {
    const item = (marker: string, word: string): string =>
      `<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">${marker}</span>${word}</p>`
    const parentheses = read(item('(1)', 'One') + item('(2)', 'Two'), 'word')
    expect(parentheses).toMatch(/^1\)/m)
    expect(parentheses).toMatch(/^2\)/m)
    const closing = read(item('1)', 'One') + item('2)', 'Two'), 'word')
    expect(closing).toMatch(/^1\)/m)
    expect(closing).toMatch(/^2\)/m)
    const letters = importDocument(item('Z.', 'Zed') + item('AA.', 'Double') + item('AB.', 'Next'),
      { from: 'html', adapter: 'word' })
    expect(letters.tree.children).toMatchObject([{
      type: 'list', marker: { style: 'A', start: 26 },
      children: [{ type: 'list_item' }, { type: 'list_item' }, { type: 'list_item' }],
    }])
    expect(letters.source).toContain('Z.  Zed')
  })

  it('keeps sibling levels and reads the final part of a compound marker', () => {
    const item = (marker: string, word: string): string =>
      `<p style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">${marker}</span>${word}</p>`
    const siblings = read(item('a.', 'Alpha') + item('b.', 'Beta'), 'word')
    expect(siblings).toMatch(/^a\. Alpha\nb\. Beta/m)
    const compound = read(item('1.1.', 'One') + item('1.2.', 'Two'), 'word')
    expect(compound).toMatch(/^\. One\n\. Two/m)
  })

  it('keeps a semicolon inside a retained Word CSS URL', () => {
    const input = '<p style="mso-list:l0 level1 lfo1;'
      + 'background-image:url(data:image/svg+xml;base64,abc);color:red">'
      + '<span style="mso-list:Ignore">1.</span>One</p>'
    expect(read(input, 'word')).toContain('background-image: url(data:image/svg+xml;base64,abc)')
  })

  it('keeps raw comments between Word lists in source order', () => {
    const input = '<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.</span>One</p>'
      + '<!-- separator -->'
      + '<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">2.</span>Two</p>'
    const source = importDocument(input, { from: 'html', adapter: 'word', rawHtml: true }).source
    expect(source.indexOf('One')).toBeLessThan(source.indexOf('<!-- separator -->'))
    expect(source.indexOf('<!-- separator -->')).toBeLessThan(source.indexOf('Two'))
  })

  it('keeps an authored target, language, class, and color on a Word item', () => {
    const input = '<p id=target lang=fr class="MsoListParagraph keep" '
      + 'style="mso-list:l0 level1 lfo1;color:red"><span style="mso-list:Ignore">1.</span>'
      + '<a href="#target">Here</a></p>'
    const source = read(input, 'word')
    expect(source).toContain('{#target .keep :fr style="color: red"}')
    expect(source).toContain('[Here](#target)')
  })

  it('cleans a Word clipboard fragment without a list and keeps saved-note export metadata', () => {
    expect(read('<!--StartFragment--><p class="MsoNormal keep" style="mso-spacerun:yes;color:red">Text</p>',
      'word')).toContain('{.keep style="color: red"}')
    expect(read('<p class="MsoNormal">Text</p>', 'word')).toContain('{.MsoNormal}')
  })

  it('checks 1,000 producer variants across marker, depth, sibling, and inline shapes', () => {
    for (let at = 0; at < 1000; at++) {
      const level = 1 + at % 3
      const roman = at % 6 === 5
      const mark = ['1.', '·', 'A.', '(1)', 'AA.', 'V.'][at % 6] ?? '1.'
      const sibling = at % 5 === 0 ? '<p>Before</p>' : ''
      const tag = at % 10 === 0 ? 'h3' : 'p'
      const item = (marker: string, word: string): string =>
        `<${tag} class=MsoListParagraph style="mso-list:l${at % 7} level${level} lfo1">`
        + `<span style="mso-list:Ignore">${marker}</span><b>${word}</b></${tag}>`
      const html = sibling + item(mark, `Item ${at}`) + (roman ? item('VI.', `Second ${at}`) : '')
      const result = read(html, 'word')
      expect(result, `variant ${at}`).toContain(`Item ${at}`)
      expect(result, `variant ${at}`).not.toContain('mso-list')
      expect(result, `variant ${at}`).not.toContain('·')
      expect(result, `variant ${at}`).toContain('*Item')
      if (roman) {
        expect(result, `variant ${at}`).toContain('{start=5}')
        expect(result, `variant ${at}`).toContain(`Second ${at}`)
      }
    }
  })

  it('checks 1,000 Google Docs wrapper variants across containers and span styles', () => {
    for (let at = 0; at < 1000; at++) {
      const container = ['p', 'div', 'blockquote'][at % 3] ?? 'p'
      const weight = ['600', '700', '900', 'bold'][at % 4] ?? '700'
      const repeatedWeight = at % 5 === 0 ? 'font-weight:400;' : ''
      const repeatedStyle = at % 7 === 0 ? 'font-style:normal;' : ''
      const html = `<${container}><b id="docs-internal-guid-${at}" style="font-weight:normal">`
        + `<span style="${repeatedWeight}font-weight:${weight}">Bold${at}</span> plain${at} `
        + `<span style="${repeatedStyle}font-style:italic">Italic${at}</span></b></${container}>`
      const result = read(html, 'google-docs')
      expect(result, `Google Docs variant ${at}`).toContain(`*Bold${at}*`)
      expect(result, `Google Docs variant ${at}`).toContain(`/Italic${at}/`)
      expect(result, `Google Docs variant ${at}`).not.toContain(`*plain${at}`)
    }
  })
})

describe('Google Docs effective style overrides (carve#8233)', () => {
  it('checks 1,000 inherited-style variants across wrappers, siblings, and containers', () => {
    for (let at = 0; at < 1000; at++) {
      const container = ['p', 'div', 'blockquote'][at % 3] ?? 'p'
      const weight = ['normal', '400', '500'][at % 3] ?? '400'
      const bold = ['600', '700', 'bold'][at % 3] ?? '700'
      const sibling = at % 2 === 0 ? '<p>Before</p>' : ''
      const inner = at % 5 === 0
        ? `<a href="/x"><span style="font-weight:${weight}">plain${at}</span> link${at}</a>`
        : at % 3 === 0
          ? `<a href="/x"><span style="font-weight:${weight}">plain${at}</span></a>`
          : `<span style="font-weight:${weight};font-style:italic">plain${at}</span>`
      const html = `${sibling}<${container}><b id="docs-internal-guid-${at}">`
        + `<span style="font-weight:${bold}">bold${at} ${inner} tail${at}</span>`
        + `</b></${container}>`
      const result = read(html, 'google-docs')
      expect(result, `variant ${at}`).toContain(`plain${at}`)
      expect(result, `variant ${at}`).toContain(`bold${at}`)
      expect(result, `variant ${at}`).toContain(`tail${at}`)
      expect(result, `variant ${at}`).not.toContain('font-weight')
      if (at % 3 === 0 || at % 5 === 0) expect(result.match(/\(\/x\)/g), `variant ${at}`).toHaveLength(1)
    }
  })

  it.each([
    [
      '<b id="docs-internal-guid-x"><span style="font-weight:700">bold '
      + '<a href="/x"><span style="font-weight:400">plain</span></a></span></b>',
      '{*bold *}[plain](/x)\n',
    ],
    [
      '<b id="docs-internal-guid-x"><span style="font-weight:700;font-style:italic">bold '
      + '<span style="font-weight:400;font-style:italic">plain</span> bold</span></b>',
      '*{/bold /}*/plain/*{/ bold/}*\n',
    ],
    [
      '<b id="docs-internal-guid-x"><span style="font-style:italic">italic '
      + '<span style="font-style:normal">plain</span> italic</span></b>',
      '{/italic /}plain{/ italic/}\n',
    ],
    [
      '<b id="docs-internal-guid-x"><span style="font-weight:700;font-style:italic">L '
      + '<a href="/x"><span style="font-style:normal">N</span></a> R</span></b>',
      '*{/L /}*{*[N](/x)*}*{/ R/}*\n',
    ],
    [
      '<b id="docs-internal-guid-x"><span style="font-style:italic">L '
      + '<a href="/x"><span style="font-weight:700;font-style:normal">N</span></a> R</span></b>',
      '{/L /}[*N*](/x){/ R/}\n',
    ],
    [
      '<b id="docs-internal-guid-x"><span style="font-weight:700">L '
      + '<a href="/x"><span style="font-weight:400">N '
      + '<span style="font-weight:bolder">X</span></span></a> R</span></b>',
      '{*L *}[N [X]{style="font-weight: bolder"}](/x){* R*}\n',
    ],
    [
      '<span style="font-weight:700">A <a href="/x"><span style="font-weight:400">plain</span> bold</a> C</span>',
      '{*A *}[plain{* bold*}](/x){* C*}\n',
    ],
    [
      '<span style="font-style:italic">A <a href="/x"><span style="font-style:normal">plain</span> italic</a> C</span>',
      '{/A /}[plain{/ italic/}](/x){/ C/}\n',
    ],
    [
      '<strong>A <span style="font-weight:normal">plain</span> C</strong>',
      '{*A *}plain{* C*}\n',
    ],
    [
      '<em>A <span style="font-style:normal">plain</span> C</em>',
      '{/A /}plain{/ C/}\n',
    ],
    [
      '<span style="font-weight:700;font-style:italic">A <span style="font-weight:400">B '
      + '<span style="font-style:normal">C</span> D</span> E</span>',
      '*{/A /}*{/B /}C{/ D/}*{/ E/}*\n',
    ],
    [
      '<span style="font-weight:700">A <a href="/x" id="target">B '
      + '<span style="font-weight:400">N</span> C</a> D</span>',
      '{*A *}[{*B *}N{* C*}](/x){#target}{* D*}\n',
    ],
    [
      '<i>A <span style="font-style:normal">B</span> C</i>',
      '{/A /}B{/ C/}\n',
    ],
    [
      '<b>A <span style="font-weight:normal">B</span> C</b>',
      '{*A *}B{* C*}\n',
    ],
    [
      '<span style="font-weight:700">A <strong>X <span style="font-weight:400">N</span> Y</strong> C</span>',
      '{*A X *}N{* Y C*}\n',
    ],
    [
      '<p style="font-weight:700">A <span style="font-weight:normal">N</span> C</p>',
      '{style=font-weight:700}\nA [N]{style="font-weight: normal"} C\n',
    ],
    [
      '<span style="font-style:oblique">A <span style="font-style:normal">B</span> C</span>',
      '[A [B]{style="font-style: normal"} C]{style="font-style: oblique"}\n',
    ],
    ['<strong id="x">A</strong>', '*A*{#x}\n'],
    ['<strong><em id="x">A</em></strong>', '*/A/{#x}*\n'],
    ['<strong id="x"><span style="font-weight:normal">A</span></strong>', '[A]{#x}\n'],
    [
      '<span style="font:italic 16px Arial;font-style:normal">A</span>',
      '[A]{style="font: italic 16px Arial; font-style: normal"}\n',
    ],
    ['<table><tr><td><span style="font-weight:700">A</span></td></tr></table>', '| *A* |\n'],
    ['<strong><img src="x" alt="foo"></strong>', '*![foo](x)*\n'],
    ['<span style="font-weight:700"><p>A</p></span>', '*A*\n'],
  ])('imports an effective style transition', (html, expected) => {
    expect(importDocument(html, { from: 'html', adapter: 'google-docs' }).source).toBe(expected)
  })

  it('keeps a direct strong child on social carriers', () => {
    for (const html of ['<span class="mention"><strong>@bob</strong></span>',
      '<span class="tag"><strong>#wow</strong></span>']) {
      expect(importDocument(html, { from: 'html', adapter: 'google-docs' }).tree)
        .toEqual(importDocument(html, { from: 'html', adapter: 'generic' }).tree)
    }
  })
})

describe('Word markers that were misread', () => {
  const word = (...markers: string[]): string => read(markers.map((marker) =>
    `<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">${marker} </span>T</p>`).join(''), 'word')

  it('keeps the text behind a marker that one comment holds', () => {
    const marker = '<!--[if !supportLists]><span style="mso-list:Ignore">1. </span><![endif]-->'
    expect(read(`<p style="mso-list:l0 level1 lfo1">${marker}Review</p>`, 'word')).toBe('- Review\n')
    expect(read(`<p style="mso-list:l0 level1 lfo1"><!--[if !supportLists]-->${marker}1.<!--[endif]-->Review</p>`, 'word'))
      .toBe('- Review\n')
  })

  it.each([
    [['A.', 'II)', 'III)'], 'A.  T\n\nII) T\nIII) T\n'],
    [['A.', 'I)', 'II)'], 'A.  T\n\nI) T\nII) T\n'],
    [['A.', 'II.', 'III.'], 'A.  T\nII.  T\nIII.  T\n'],
    [['h.', 'i.', 'j.'], 'h. T\ni. T\nj. T\n'],
    [['III.', 'V.'], 'III.  T\n\n\n\n{start=5}\nI.  T\n'],
  ])('reads the markers %j', (markers, expected) => {
    expect(word(...markers)).toBe(expected)
  })
})
