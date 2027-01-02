// carve#8687: CSS comments in the clipboard cleanup (C2-M-102), the clipboard markers of a note, and snippet copies at page breaks.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const WORD: Array<[string, string, string]> = [
  ['a note that is the only marked paragraph', '<p>x<a href="#_ftn1" name="_ftnref1">[1]</a></p>'
    + '<p style="mso-list:l0 level1 lfo1">'
    + '<span style="mso-list:Ignore">1.</span><a href="#_ftnref1" name="_ftn1">[1]</a> Note.</p>',
    'x[^1]\n\n[^1]: [1.]{} Note.\n'],
  ['a line break with an inline copy',
    '<br data-carve-snippet="1:inline:$a" style="break-before:page">',
    '{.page-break}\n***\n\n{{ $a }}\n'],
  ['a marker inside pre',
    '<pre><span data-carve-snippet="1:inline:$a">code</span></pre><p data-carve-snippet="1:block:$g" style="break-before:page"></p>',
    '```\ncode\n```\n\n{.page-break}\n***\n\n{{ $g }}\n'],
  ['a disabled declaration',
    '<!--StartFragment--><p style="color:red;/* a;font-size:12pt; */">b</p>',
    '{style="color: red; /* a;font-size:12pt; */"}\nb\n'],
  ['a comment in a value',
    '<!--StartFragment--><p style="color:/* a;b */red;mso-y:1">b</p>',
    '{style="color: /* a;b */red"}\nb\n'],
  ['a comment behind the last declaration',
    '<!--StartFragment--><p style="color:red;/* note */">b</p>',
    '{style="color: red; /* note */"}\nb\n'],
  ['only a comment left',
    '<!--StartFragment--><p style="mso-y:1;/* note */">b</p>',
    '{style="/* note */"}\nb\n'],
  ['a comment in a removed declaration',
    '<!--StartFragment--><p style="mso-/* a;b */y:1;color:red">b</p>',
    '{style="color: red"}\nb\n'],
  ['a comment beside a property name',
    '<!--StartFragment--><p style="/* A:B */COLOR/* C */:Red">b</p>',
    '{style="/* A:B */color/* C */: Red"}\nb\n'],
  ['two comments in a property name',
    '<!--StartFragment--><p style="CO/* A */LO/* B:C */R : Red">b</p>',
    '{style="co/* A */lo/* B:C */r: Red"}\nb\n'],
  ['an unclosed comment',
    '<!--StartFragment--><p style="color:red;/* a;mso-y:1">b</p>',
    '{style="color: red; /* a;mso-y:1"}\nb\n'],
  ['a comment opener in a string',
    '<!--StartFragment--><p style="font-family:\'/*\';mso-y:1;color:red">b</p>',
    '{style="font-family: \'/*\'; color: red"}\nb\n'],
  ['a comment opener in parentheses',
    '<!--StartFragment--><p style="background:url(/*);mso-y:1;color:red">b</p>',
    '{style="background: url(/*); color: red"}\nb\n'],
  ['a comment in a list declaration',
    '<p style="mso-list:l0 level1/* a;b */ lfo1"><span style="mso-list:/* c */Ignore">1.</span>a</p>',
    '. a\n'],
  ['a disabled list declaration',
    '<p style="/* ;mso-list:l0 level1 lfo1; */color:red">a</p>',
    '{style="/* ;mso-list:l0 level1 lfo1; */color:red"}\na\n'],
  ['a marked paragraph without a list',
    '<p style="mso-list:none;mso-y:1;color:red">a</p>',
    '{style="color: red"}\na\n'],
]

const DOCS: Array<[string, string, string]> = [
  ['a weight with a fraction',
    '<p>x <span style="font-weight:700.0">b</span> <span style="font-weight:+6e2">c</span> <span style="font-weight:400.5">d</span></p>',
    'x *b* *c* d\n'],
  ['a negative weight',
    '<p>x <span style="font-weight:-700">b</span></p>',
    'x [b]{style="font-weight: -700"}\n'],
  ['a disabled weight',
    '<p>x <span style="color:red;/* a;font-weight:bold; */">b</span></p>',
    'x [b]{style="color: red; /* a;font-weight:bold; */"}\n'],
  ['a comment beside the property name',
    '<p>x <span style="font-weight/* a */:bold;color:red">b</span></p>',
    'x *b*{style="color: red"}\n'],
  ['a comment in the value',
    '<p>x <span style="font-style:/* a;b */italic">b</span></p>',
    'x /b/\n'],
  ['a comment alone',
    '<p>x <span style="font-weight:bold;/* a */">b</span></p>',
    'x *b*{style="/* a */"}\n'],
  ['a no-break space beside the value',
    '<p>x <span style="font-weight:&nbsp;bold">b</span></p>',
    'x [b]{style="font-weight: \u00a0bold"}\n'],
  ['a vertical tab and an ideographic space beside a comment',
    '<p>x <span style="color:\v/* a */red\u3000;font-weight:\f bold\t">b</span></p>',
    'x *b*{style="color: \v/* a */red\u3000"}\n'],
]

const BREAK = '{.page-break}\n***\n'

describe('carve#8687', () => {
  it.each(WORD)('word: %s', (_, html, source) => {
    expect(importDocument(html, { from: 'html', adapter: 'word' }).source).toBe(source)
  })

  it.each(DOCS)('google-docs: %s', (_, html, source) => {
    expect(importDocument(html, { from: 'html', adapter: 'google-docs' }).source).toBe(source)
  })

  it.each([['<a href="x"><pre>', '</pre></a>', '[[{{ $a }}]{}](x)'], ['<h1>t<pre>', '</pre></h1>', '= t [{{ $a }}]{}'],
    ['<b><div><pre>', '</pre></div></b>', '*[[{{ $a }}]{}]{}*']])('claims the ordinal of a carrier in %s', (open, close, source) => {
    const copy = '<span data-carve-snippet="1:inline:$a"></span>'
    const html = `${open}${copy}${close}<p>${copy}<br style="break-before:page"></p>`
    expect(importDocument(html, { from: 'html', adapter: 'word' }).source).toBe(`${source}\n\n${BREAK}`)
  })

  it.each([
    '<code><span data-carve-snippet="1:inline:$a">c</span></code>',
    '<math><mi data-carve-snippet="1:inline:$a">c</mi></math>',
  ])('claims no ordinal in %s', code => {
    const html = `<p>a ${code}</p>`
      + '<p data-carve-snippet="1:block:$g" style="break-before:page"></p>'
    expect(importDocument(html, { from: 'html', adapter: 'word' }).source).toMatch(/\n\*{3}\n\n\{\{ \$g \}\}\n$/)
  })
})
