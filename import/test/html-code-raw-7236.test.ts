import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function read(html: string, rawHtml = false): { source: string, dropped: string[] } {
  const result = importDocument(html, { from: 'html', rawHtml })
  return { source: result.source, dropped: result.diagnostics
    .filter(entry => entry.code === 'import-element-dropped').map(entry => entry.foreignType ?? '') }
}

describe('carve#7236: C2-M-066 applies inside code values', () => {
  it.each([
    ['<pre><code>a<script>secret</script>b</code></pre>', '```\nab\n```\n', ['script']],
    ['<pre><code>a<style>secret</style>b</code></pre>', '```\nab\n```\n', ['style']],
    ['<pre>a<noscript>secret</noscript>b</pre>', '```\nab\n```\n', ['noscript']],
    ['<p><code>a<style>s</style>b</code></p>', '`ab`\n', ['style']],
    ['<pre><code>a<template>secret</template>b</code></pre>', '```\nab\n```\n', ['template']],
    ['<pre><code>a<!-- c -->b</code></pre>', '```\nab\n```\n', ['#comment']],
    ['<p><code>a<b>x<script>secret</script>y</b>b</code></p>', '`axyb`\n', ['script']],
    ['<p><code>a<span data-carve-raw="html">secret</span>b</code></p>', '`ab`\n', ['span']],
    ['<pre><code>a<input type="text">b</code></pre>', '```\nab\n```\n', ['input']],
    ['<pre><code>ab</code><script>secret</script></pre>', '```\nab\n```\n', ['script']],
    ['<pre><style>secret</style><code>a<script>secret</script>b</code></pre>', '```\nab\n```\n', ['style', 'script']],
  ] as const)('drops raw descendants in %s', (html, source, dropped) => {
    expect(read(html)).toEqual({ source, dropped })
  })

  it('keeps the previous code value when rawHtml is on', () => {
    expect(read('<pre><code>a<script>secret</script>b</code></pre>', true))
      .toEqual({ source: '```\nasecretb\n```\n', dropped: [] })
  })
})
