import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { FIXES, fixSource } from '../fix.ts'
import { parseArgs } from '../flags.ts'
import { lint } from '../../lint/lint.ts'
import { CATALOG } from '../../lint/catalog.ts'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')
const dirs: string[] = []

function temp(files: Record<string, string>): string {
  const path = mkdtempSync(join(tmpdir(), 'carve-engine-'))
  dirs.push(path)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text)
  return path
}

function cli(args: string[], input = '', cwd = root): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('carve fix and carve lint --fix', () => {
  // carve#6499: upgrade no longer turns the djot- rules on, so these fixes turn on by id the ones it turned on before. The
  // -braced rules stay at their default: they report the braced spelling a fix writes.
  const djot = Object.fromEntries(['djot-definition-list', 'djot-emphasis-underscore', 'djot-heading-continuation',
    'djot-intraword-underscore', 'djot-ordered-marker', 'djot-plus-bullet', 'djot-subscript-tilde', 'djot-superscript-caret',
    'djot-tag-mention', 'djot-typography-sign'].map((id) => [id, 'on' as const]))

  it('rewrites each habit to the replacement its rule documents', () => {
    const cases: [string, string][] = [
      ['a **b** c\n', 'a *b* c\n'],
      ['a ~~b~~ c\n', 'a {~b~} c\n'],
      ['a _b_ c\n', 'a /b/ c\n'],
      ['snake_case_name\n', 'snake{/case/}name\n'],
      ['x^2^ y\n', 'x{^2^} y\n'],
      ['a =b= c\n', 'a {=b=} c\n'],
      ['+ one\n+ two\n', '- one\n- two\n'],
      ['# Title ##  \n', '# Title\n'],
      ['a\n\n---\n', 'a\n\n***\n'],
      ['**a ~~b~~ c**\n', '*a {~b~} c*\n'],
      ['> - **ä😀**\n', '> - *ä😀*\n'],
    ]
    for (const [input, output] of cases) expect(fixSource(input, { upgrade: true, rules: djot }).output, JSON.stringify(input)).toBe(output)
  })

  it('keeps a 0.2 spelling that only a migration notice reports, unless the notice is on (C2-T-049)', () => {
    for (const input of ['a =x= b\n', 'a _x_ b\n', 'H~2~O\n', 'x^2^\n', 'a\n\n---\n', '+ x\n']) {
      expect(fixSource(input, {}).output, JSON.stringify(input)).toBe(input)
    }
    expect(fixSource('---\ncarve: 0.1\n---\na =x= b\n', {}).output).toBe('---\ncarve: 0.1\n---\na {=x=} b\n')
    expect(fixSource('a =x= b\n', { rules: { 'deprecated-bare-highlight': 'on' } }).output).toBe('a {=x=} b\n')
    expect(fixSource('a =x= b\n', { upgrade: true, rules: { 'deprecated-bare-highlight': 'off' } }).output).toBe('a =x= b\n')
    expect(fixSource('a **b**\n', {}).output).toBe('a *b*\n')
  })

  it('leaves a range that two rules would rewrite differently, and a fix that would not hold', () => {
    // djot-subscript-tilde reads `~t~` as subscript, deprecated-bare-strike as strike.
    expect(fixSource('a ~t~ b\n', { upgrade: true, rules: djot }).output).toBe('a ~t~ b\n')
    // CC-1354: djot-subscript-tilde-braced then reports the strike, which does not withhold the fix.
    expect(fixSource('a ~t~ b\n', { upgrade: true, rules: { ...djot, 'djot-subscript-tilde': 'off' } }).output).toBe('a {~t~} b\n')
    // A `-` line directly below text opens no list, so the `+` stays.
    expect(fixSource('x\n+ y\n', {}).output).toBe('x\n+ y\n')
    expect(fixSource('a **b** c\n', { rules: { 'markdown-strong-double-star': 'off' } }).output).toBe('a **b** c\n')
  })

  it('every fixable rule is in the catalog, and the fixed source no longer reports it', () => {
    for (const id of FIXES.keys()) if (id !== 'fence-title-syntax') expect(CATALOG[id], id).toBeDefined()
    const input = 'a **b** ~~c~~ _d_ x^2^ =e=\n\n+ item\n\n# T ##\n\n---\n'
    const fixed = fixSource(input, { upgrade: true, rules: djot }).output
    const left = lint(fixed, { rules: Object.fromEntries([...FIXES.keys()].filter((id) => id !== 'fence-title-syntax').map((id) => [id, 'on'])) })
    expect(left.filter((entry) => FIXES.has(entry.code as never)).map((entry) => entry.code)).toEqual([])
  })

  it('fix is lint --fix: source on standard output, remaining entries and the summary on standard error', () => {
    const result = cli(['fix', '--upgrade', '--rules', '{"djot-subscript-tilde":"on"}'], 'a **b**\n\n# T ##\n\nx ~t~ y\n')
    expect(result.stdout).toBe('a *b*\n\n# T\n\nx ~t~ y\n')
    expect(result.stderr).toContain('<stdin>: fixed markdown-strong-double-star 1, heading-closing-hashes 1')
    expect(result.stderr).toMatch(/<stdin>:5:3: warning deprecated-bare-strike /)
    expect(result.status).toBe(1)
    expect(cli(['lint', '--fix'], 'a **b**\n').stdout).toBe('a *b*\n')
  })

  it('--write replaces the file, and lint writes what remains as usual', () => {
    const dir = temp({ 'a.crv': 'a **b**\n', 'b.crv': 'clean\n' })
    const result = cli(['fix', '-w', 'a.crv', 'b.crv'], '', dir)
    expect([result.status, result.stdout]).toEqual([0, ''])
    expect(readFileSync(join(dir, 'a.crv'), 'utf8')).toBe('a *b*\n')
    expect(readFileSync(join(dir, 'b.crv'), 'utf8')).toBe('clean\n')
  })

  it('refuses --write without --fix and --json with the source on standard output', () => {
    expect(() => parseArgs(['lint', '--write'])).toThrow('--write needs --fix')
    expect(() => parseArgs(['fix', '--json'])).toThrow('--json needs --write')
    expect(parseArgs(['fix', '--json', '--write', 'a.crv']).values).toEqual({ fix: true, json: true, write: true })
  })

  it('refuses the pinned --llms flag with incompatible lint modes', () => {
    expect(() => parseArgs(['lint', '--llms', '--json', 'a.crv'])).toThrow('--llms cannot be combined')
    expect(() => parseArgs(['lint', '--llms', '--fix', 'a.crv'])).toThrow('--llms cannot be combined')
  })
})

describe('carve flatten', () => {
  it('writes one file with every include expanded', () => {
    const dir = temp({ 'main.crv': '= Main\n\n{{ part.crv }}\n\nEnd.\n', 'part.crv': '---\nx: 1\n---\n== Part\n\n{{ leaf.crv }}\n',
      'leaf.crv': 'Leaf *text*.\n' })
    const result = cli(['flatten', 'main.crv'], '', dir)
    expect([result.status, result.stdout, result.stderr]).toEqual([0, '= Main\n\n== Part\n\nLeaf *text*.\n\nEnd.\n', ''])
  })

  it('refuses a file whose include did not expand, and one whose keys meet in one scope', () => {
    const dir = temp({ 'bad.crv': '{{ nope.crv }}\n', 'dup.crv': '{{ a.crv }}\n\n{{ b.crv }}\n',
      'a.crv': 'A [^n].\n\n[^n]: One.\n', 'b.crv': 'B [^n].\n\n[^n]: Two.\n', 'ok.crv': 'fine\n' })
    const bad = cli(['flatten', 'bad.crv', 'ok.crv'], '', dir)
    expect(bad.status).toBe(1)
    expect(bad.stdout).toBe('fine\n')
    expect(bad.stderr).toMatch(/^carve\[include-unresolved\]: bad\.crv:[^\n]*\nbad\.crv:1:1: warning include-not-found /)
    const dup = cli(['flatten', 'dup.crv'], '', dir)
    expect([dup.status, dup.stdout]).toEqual([1, ''])
    expect(dup.stderr).toMatch(/^carve\[flatten-changed\]: dup\.crv/)
    const stdin = cli(['flatten'], '{{ a.crv }}\n', dir)
    expect(stdin.stderr).toContain('include-no-resolver')
    expect(cli(['flatten', '--include-root', '.'], '{{ a.crv }}\n', dir).stdout).toBe('A [^n].\n\n[^n]: One.\n')
  })

  it('writes a definition that an include brings into a container behind the outermost block', () => {
    const dir = temp({ 'main.crv': '> {{ a.crv }}\n', 'order.crv': '> {{ s.crv }}\n\n{$v}: two\n', 'twice.crv': '> {{ a.crv }}\n\n> {{ a.crv }}\n',
      'a.crv': 'hi[^n]\n\n[^n]: note\n', 's.crv': 'v {{ $v }}\n\n{$v}: one\n' })
    const run = (file: string): unknown[] => {
      const { status, stdout, stderr } = cli(['flatten', file], '', dir)
      return [status, stdout, stderr.split(':')[0]]
    }
    expect(run('main.crv')).toEqual([0, '> hi[^n]\n\n[^n]: note\n', ''])
    expect(run('order.crv')).toEqual([0, '> v {{ $v }}\n\n{$v}: one\n\n{$v}: two\n', ''])
    expect(run('twice.crv')).toEqual([1, '', 'carve[flatten-changed]'])
  })
})

describe('--output, --strict, --ignore and upgrade --migrate', () => {
  it('-o and --output write the product of render, fmt and import to a file', () => {
    const dir = temp({ 'a.crv': 'a *b*\n', 'b.crv': 'c\n' })
    expect(cli(['render', '-o', 'out.html', 'a.crv', 'b.crv'], '', dir)).toEqual({ status: 0, stdout: '', stderr: '' })
    expect(readFileSync(join(dir, 'out.html'), 'utf8')).toBe('<p>a <strong>b</strong></p>\n<p>c</p>\n')
    cli(['fmt', '--output=f.crv'], '= T\n', dir)
    expect(readFileSync(join(dir, 'f.crv'), 'utf8')).toBe('= T\n')
    cli(['import', '--from=html', '-o', 'i.crv'], '<p><em>x</em></p>', dir)
    expect(readFileSync(join(dir, 'i.crv'), 'utf8')).toBe('/x/\n')
    writeFileSync(join(dir, 'keep.html'), 'KEEP\n')
    expect(cli(['render', '-o', 'keep.html', 'missing.crv'], '', dir).status).toBe(2)
    expect(readFileSync(join(dir, 'keep.html'), 'utf8')).toBe('KEEP\n')
    expect(() => parseArgs(['fmt', '-o', 'x', '--check'])).toThrow('--output cannot be combined')
    expect(() => parseArgs(['render', '-o', 'x', '--report-losses', 'x'])).toThrow('cannot write the same path')
    expect(() => parseArgs(['ast', '-o', 'x'])).toThrow('unknown flag -o')
  })

  it('a refused run leaves the file of --output as it was', () => {
    const files = { 'lossy.crv': '[x](javascript:x)\n', 'lossy.html': '<canvas>z</canvas>', 'a.crv': 'a\n', 'out': 'KEEP\n' }
    const dir = temp(files)
    for (const [status, ...command] of [
      [1, 'import', '--from=html', '--strict-losses', 'lossy.html'], [1, 'render', '--strict-losses', 'lossy.crv'],
      [1, 'render', '--to=markdown', '--strict-losses', 'lossy.crv'], [2, 'import', '--from=html', 'missing.html'],
      [2, 'fmt', 'missing.crv'], [2, 'flatten', 'missing.crv'], [2, 'fmt', '--from-ast', 'a.crv'],
    ] as const) {
      for (const target of ['out', 'new']) {
        expect([command, cli([...command, '-o', target], '', dir).status]).toEqual([command, status])
        expect(readdirSync(dir).sort()).toEqual(Object.keys(files).sort())
        expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('KEEP\n')
      }
    }
    expect(cli(['render', '--strict-losses', 'a.crv', 'lossy.crv', '-o', 'out'], '', dir).status).toBe(1)
    expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('<p>a</p>\n')
  })

  it('C2-T-053: a run leaves an input that it has no result for, and writes any other output', () => {
    const run = (output: string, ...inputs: string[]): [number | null, string] => {
      const dir = temp({ 'a.crv': 'a\n', 'z.crv': 'z\n', 'out': 'KEEP\n' })
      symlinkSync('z.crv', join(dir, 'link.crv'))
      const { status } = cli(['fmt', '-o', output, ...inputs], '', dir)
      return [status, readFileSync(join(dir, output), 'utf8')]
    }
    expect(run('z.crv', 'a.crv', 'missing.crv', 'z.crv')).toEqual([2, 'z\n'])
    expect(run('link.crv', 'a.crv', 'missing.crv', './z.crv')).toEqual([2, 'z\n'])
    expect(run('z.crv', 'a.crv', 'z.crv', 'missing.crv')).toEqual([2, 'a\nz\n'])
    expect(run('out', 'a.crv', 'missing.crv', 'z.crv')).toEqual([2, 'a\n'])
    expect(run('z.crv', 'z.crv', 'missing.crv', 'z.crv')).toEqual([2, 'z\n'])
    expect(run('z.crv', 'a.crv', 'z.crv')).toEqual([0, 'a\nz\n'])
    const dir = temp({ 'a.crv': 'a\n', 'lossy.crv': '[x](javascript:x)\n', 'include.crv': '{{ missing.crv }}\n', 'empty.crv': '' })
    for (const [name, status, ...command] of [
      ['lossy.crv', 1, 'render', '--strict-losses'], ['include.crv', 1, 'flatten'],
    ] as const) {
      const text = readFileSync(join(dir, name), 'utf8')
      expect([name, cli([...command, '-o', name, 'a.crv', name], '', dir).status]).toEqual([name, status])
      expect(readFileSync(join(dir, name), 'utf8')).toBe(text)
    }
    expect(cli(['fmt', '-o', 'empty.crv', 'a.crv', 'empty.crv'], '', dir).status).toBe(0)
    expect(readFileSync(join(dir, 'empty.crv'), 'utf8')).toBe('a\n\n')
    expect(cli(['fmt', '-o', 'new.crv', 'a.crv', './new.crv'], '', dir).status).toBe(2)
    expect(existsSync(join(dir, 'new.crv'))).toBe(false)
  })

  it('--strict fails a file that wrote any entry: a render loss, or a lint hint', () => {
    const render = cli(['render', '--strict'], '{{ e }}\n')
    expect([render.status, render.stdout]).toEqual([1, '<p>{{ e }}</p>\n'])
    expect(cli(['render', '--strict'], 'a\n').status).toBe(0)
    expect(cli(['lint'], 'a\n\n---\n').status).toBe(0)
    expect(cli(['lint', '--strict'], 'a\n\n---\n').status).toBe(0)
    expect(cli(['lint', '--strict', '--upgrade'], 'a\n\n---\n').status).toBe(1)
  })

  it('lint --ignore drops the entries of a file id, repeatable', () => {
    const dir = temp({ 'm.crv': '= M\n\n{{ p.crv }}\n\n{{ q.crv }}\n', 'p.crv': 'a **b**\n', 'q.crv': 'c ~~d~~\n' })
    expect(cli(['lint', 'm.crv'], '', dir).stdout).toMatch(/^p\.crv:1:3: .*\nq\.crv:1:3: /)
    expect(cli(['lint', '--ignore', 'p.crv', 'm.crv'], '', dir).stdout).toMatch(/^q\.crv:1:3: /)
    expect(cli(['lint', '--ignore', 'p.crv', '--ignore=q.crv', 'm.crv'], '', dir)).toEqual({ status: 0, stdout: '', stderr: '' })
  })

  it('upgrade --migrate respells a reference that misses its target only by case', () => {
    const dir = temp({ 'u.crv': '# Intro\n\nSee </#intro>.\n' })
    expect(cli(['upgrade', 'u.crv'], '', dir).stdout).toBe('# Intro\n\nSee </#intro>.\n')
    const migrated = cli(['upgrade', '--migrate', 'u.crv'], '', dir)
    expect([migrated.status, migrated.stdout]).toEqual([0, '# Intro\n\nSee </#Intro>.\n'])
    expect(migrated.stderr).toContain('u.crv:3: case-reference rewrite:')
  })
})

describe('--extensions and --extension-options (C2-T-010)', () => {
  const tabs = ':::: tabs\n::: tab "A"\na\n:::\n::::\n'

  it('registers every standard extension of the catalog on render, fmt, lint and ast', () => {
    const dir = temp({ 'a.crv': tabs })
    const catalog = JSON.parse(readFileSync(join(root, 'data/extensions.json'), 'utf8')) as { extensions: { name: string }[] }
    const names = JSON.stringify(catalog.extensions.map((entry) => entry.name))
    for (const command of ['render', 'fmt', 'lint', 'ast']) {
      const result = cli([command, '--extensions', names, 'a.crv'], '', dir)
      expect([command, result.status, result.stderr]).toEqual([command, 0, ''])
    }
  })

  it('registers a tab together with its group, and the spoiler forms together (C2-X-064)', () => {
    const dir = temp({ 'a.crv': tabs, 's.crv': ':spoiler[x]\n\n::: spoiler\ny\n:::\n' })
    type Tree = { name?: string, children: Tree[] }
    const tab = JSON.parse(cli(['ast', '--extensions', '["carve.tab"]', 'a.crv'], '', dir).stdout) as Tree
    expect(tab.children[0]?.name).toBe('carve.tabs')
    const spoiler = JSON.parse(cli(['ast', '--no-positions', '--extensions', '["carve.spoiler"]', 's.crv'], '', dir).stdout) as Tree
    expect([spoiler.children[0]?.children[0]?.name, spoiler.children[1]?.name]).toEqual(['carve.spoiler', 'carve.spoilerBlock'])
  })

  it('renders each catalog name with its renderer, never the fallback (carve#6750)', () => {
    const fence = (language: string, body: string): string => ['```' + ` ${language}`, body, '```'].join('\n')
    const svg = '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'
    const dir = temp({ 'a.crv': [
      'See :cite[doe] and :wiki[Main Page|home] and :spoiler[s].', `::: code-group\n${fence('js', 'a')}\n:::`,
      '::: details "T"\nb\n:::', '::: spoiler "P"\nc\n:::', fence('mermaid', 'graph A'), fence('math', 'x'),
      fence('img', svg), fence('image', svg), tabs,
    ].join('\n\n') })
    const catalog = JSON.parse(readFileSync(join(root, 'data/extensions.json'), 'utf8')) as { extensions: { name: string }[] }
    // A tab renders through its group's renderer.
    for (const name of new Set(catalog.extensions.map((entry) => entry.name).filter((name) => name !== 'carve.tab'))) {
      const result = cli(['render', '--extensions', JSON.stringify([name]), 'a.crv'], '', dir)
      expect([name, result.status, result.stderr.includes(`"${name}"`)]).toEqual([name, 0, false])
    }
  })

  it('renders each 0.1 CLI name of the catalog, never as the core render (carve#6766, C2-X-071 to C2-X-075)', () => {
    const fence = (word: string, body: string): string => '```' + `${word}\n${body}\n` + '```'
    const doc: Record<string, string> = {
      'carve.autolink': 'see https://e.com', 'carve.codeCallouts': `${fence('js', 'a <1>')}\n<1> one`,
      'carve.colorSwatch': ':color[red]', 'carve.externalLinks': '[a](https://x.org)',
      'carve.glossary': ':term[A]\n\n::: glossary\n:: A\n: a\n:::', 'carve.headingNumbers': '= A',
      'carve.headingPermalinks': '= A', 'carve.headingReference': '= A\n\n[A][]', 'carve.index': ':index[a]\n\n::: index\n:::',
      'carve.indexTerm': ':index[a]', 'carve.listTable': '::: list-table\n- - a\n:::', 'carve.semanticSpan': '[x]{samp}',
      'carve.smartQuotes': '"a"', 'carve.tabNormalize': '`a\tb`', 'carve.term': ':term[A]', 'carve.toc': '= A',
      'carve.tocPlacement': '::: toc\n:::\n\n= A',
      ...Object.fromEntries(['abc', 'chart', 'd2', 'dot', 'graphviz', 'plantuml', 'puml', 'vega-lite', 'wavedrom']
        .map((word) => [`carve.fencedRender.${word}`, fence(word, '{}')])),
    }
    const locale = '{"carve.smartQuotes":{"locale":"de"}}'
    for (const [name, text] of Object.entries(doc)) {
      const dir = temp({ 'a.crv': `${text}\n` })
      const extra = name === 'carve.smartQuotes' ? ['--smart-typography', '--extension-options', locale] : []
      const core = cli(['render', ...extra.slice(0, 1), 'a.crv'], '', dir)
      const result = cli(['render', ...extra, '--extensions', JSON.stringify([name]), 'a.crv'], '', dir)
      expect([name, result.status, result.stderr, result.stdout === core.stdout]).toEqual([name, 0, '', false])
    }
  })

  it('renders details, spoilers and wiki links as carve-php and carve-rs do (carve#6750)', () => {
    const dir = temp({ 'a.crv': '::: details "More *info*"\nBody.\n:::\n\nSome :spoiler[secret] and :wiki[Main Page|home].\n\n::: spoiler\nHidden.\n:::\n' })
    const names = '["carve.details","carve.spoiler","carve.spoilerBlock","carve.wiki"]'
    const html = [
      '<details>', '  <summary>More <strong>info</strong></summary>', '  <p>Body.</p>', '</details>',
      '<p>Some <span class="spoiler">secret</span> and <a href="main-page" class="wikilink" data-wikilink="Main Page">home</a>.</p>',
      '<details class="spoiler">', '  <summary>Spoiler</summary>', '  <p>Hidden.</p>', '</details>', '',
    ].join('\n')
    expect(cli(['render', '--extensions', names, 'a.crv'], '', dir)).toEqual({ status: 0, stdout: html, stderr: '' })
    // The tree of `ast` renders the same: its title slot and spoiler content are the catalog's.
    writeFileSync(join(dir, 'a.json'), cli(['ast', '--extensions', names, 'a.crv'], '', dir).stdout)
    expect(cli(['render', '--from-ast', '--extensions', names, 'a.json'], '', dir)).toEqual({ status: 0, stdout: html, stderr: '' })
    const revealed = cli(['render', '--mode', 'static', '--extensions', names, 'a.crv'], '', dir).stdout
    expect(revealed).toContain('<details open>')
    expect(revealed).toContain('<span class="spoiler spoiler-revealed">secret</span>')
    expect(revealed).toContain('<section class="spoiler spoiler-revealed">\n  <h3 class="spoiler-title">Spoiler</h3>')
  })

  it('registers them for render --to markdown as well', () => {
    const dir = temp({ 'a.crv': tabs })
    const core = cli(['render', '--to', 'markdown', 'a.crv'], '', dir)
    expect(core.stderr).toContain('markdown-container-flattened')
    const registered = cli(['render', '--to', 'markdown', '--extensions', '["carve.tabs"]', 'a.crv'], '', dir)
    expect([registered.stdout, registered.stderr]).toEqual(['**A**\n\na\n', ''])
  })

  it('refuses with usage what the catalog does not name', () => {
    const dir = temp({ 'a.crv': tabs })
    const refused = [
      ['--extensions', '"carve.tabs"'],
      ['--extensions', '["all"]'],
      ['--extension-options', '{"carve.tabs":{"mode":"aria"}}'],
      ['--extensions', '["carve.tabs"]', '--extension-options', '[]'],
      ['--extensions', '["carve.tabs"]', '--extension-options', '{"carve.tabs":{"mode":"radio"}}'],
      ['--extensions', '["carve.tabs"]', '--extension-options', '{"carve.tabs":{"color":"red"}}'],
      ['--extensions', '["carve.mathBlock"]', '--extension-options', '{"carve.mathBlock":{"mode":"aria"}}'],
    ]
    for (const flags of refused) {
      const result = cli(['render', ...flags, 'a.crv'], '', dir)
      expect([flags, result.status, result.stdout, /^carve\[usage\]:/.test(result.stderr)]).toEqual([flags, 2, '', true])
    }
  })

  it('takes any string as the smart quotes locale and falls back to its language, then en (C2-X-075, carve-rs#4838)', () => {
    const dir = temp({ 'a.crv': '"a" \'b\'\n' })
    const quoted = (locale: unknown) => cli(['render', '--smart-typography', '--extensions', '["carve.smartQuotes"]',
      '--extension-options', JSON.stringify({ 'carve.smartQuotes': { locale } }), 'a.crv'], '', dir)
    const cases: [string, string][] = [
      ['xx', '“a” ‘b’'], ['', '“a” ‘b’'], ['de-AT', '„a“ ‚b‘'], ['DE_ch', '«a» ‹b›'], ['De-cH-x', '„a“ ‚b‘'],
      ['PT_br', '«a» “b”'], ['-de', '“a” ‘b’'], ['constructor', '“a” ‘b’'], ['toString-x', '“a” ‘b’'],
    ]
    for (const [locale, html] of cases) {
      expect([locale, quoted(locale)]).toEqual([locale, { status: 0, stdout: `<p>${html}</p>\n`, stderr: '' }])
    }
    for (const locale of [1, null, ['de'], { a: 'de' }]) {
      const result = quoted(locale)
      expect([locale, result.status, result.stdout, /^carve\[usage\]:/.test(result.stderr)]).toEqual([locale, 2, '', true])
    }
  })
})
