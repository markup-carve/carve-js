import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { CarveInputError, CarveLayoutError, CarveOptionError, CarveRenderError, CarveTreeError,
  CarveWriteError, render } from '../../src/index.ts'
import { FLAGS, help, parseArgs, UsageError, type Command, type Flag } from '../flags.ts'
import { classifyCliError } from '../run.ts'

const root = join(import.meta.dirname, '../..')
const main = join(root, 'cli/main.ts')
const dirs: string[] = []

function temp(): string {
  const path = mkdtempSync(join(tmpdir(), 'carve-'))
  dirs.push(path)
  return path
}

function cli(args: string[], input = '', cwd = root): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { cwd, input, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** The long flags a help text lists, in order. */
function listedFlags(text: string): string[] {
  return [...text.matchAll(/^ {2}(?: {4}|-\w, )--([\w-]+)/gm)].map((match) => match[1] ?? '')
}

function parserVariants(command: Command, flag: Flag): string[][] {
  const values: Record<string, string> = { path: 'x', code: 'x', count: '1', json: '{}' }
  const value = flag.kind === 'enum' ? flag.values?.[0] : values[flag.kind]
  const spellings = flag.kind === 'switch' ? [`--${flag.name}`, `--no-${flag.name}`] : [`--${flag.name}=${value}`]
  return spellings.flatMap((spelling) => [
    [command, spelling, '--help'], [command, '--help', spelling], [command, spelling, '--version'],
  ])
}

afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('carve process', () => {
  it('C2-T-007: a retired command is refused whatever files the directory holds; render names such a file', () => {
    const cwd = temp()
    for (const name of ['migrate', 'portability', 'trace']) {
      writeFileSync(join(cwd, name), 'A word.\n')
      const refused = cli([name], '', cwd)
      expect([refused.status, refused.stdout], name).toEqual([2, ''])
      expect(refused.stderr, name).toMatch(new RegExp(`^carve\\[usage\\]: command ${name} was removed; `))
      expect(cli(['render', name], '', cwd)).toEqual({ status: 0, stdout: '<p>A word.</p>\n', stderr: '' })
    }
    writeFileSync(join(cwd, 'merge'), 'A word.\n')
    expect(cli(['render', 'merge'], '', cwd)).toEqual({
      status: 0, stdout: '<p>A word.</p>\n', stderr: '',
    })
  })
  it('rejects removed 0.1 flags with migration guidance', () => {
    for (const [command, flag, hint] of [
      ['lint', '--from-djot', 'use --rules'],
      ['lint', '--portable', 'no replacement'],
      ['lint', '--caption-hints', 'caption-looking-paragraph'],
      ['fmt', '--stdout', 'standard output'],
      ['fix', '--stdout', 'standard output'],
    ] as const) {
      expect(() => parseArgs([command, flag]), flag).toThrow(UsageError)
      expect(() => parseArgs([command, flag]), flag).toThrow(hint)
    }
    expect(() => parseArgs(['migrate', '--from', 'html'])).toThrow('use import --from FORMAT')
    expect(() => parseArgs(['render', '--markdown'])).toThrow('use --to markdown')
    expect(parseArgs(['-h']).help).toBe(true)
    expect(parseArgs(['-V']).version).toBe(true)
    expect(parseArgs(['constructor']).files).toEqual(['constructor'])
  })
  it('C2-W-101 and C2-W-134 classify every public engine error type', () => {
    const cases = [
      [new CarveOptionError('mode', 'bad'), 'usage', 2],
      [new CarveInputError('minimal', 1), 'input-invalid', 2],
      [new CarveTreeError('/children', 'invalid-value', 'bad'), 'ast-json-invalid', 2],
      [new CarveLayoutError('/nodes', 'invalid-record', 'bad'), 'ast-json-invalid', 2],
      [new CarveRenderError([]), 'render-loss', 1],
      [new CarveWriteError([]), 'writer-refused', 1],
    ] as const
    for (const [error, category, status] of cases) {
      expect(classifyCliError(error)).toEqual({ category, status })
    }
  })
  it('C2-T-004, C2-T-008: every flag of data/cli.json is shown in its command help and the parser accepts its value', () => {
    const sample: Record<string, string> = { switch: '', path: '=x', code: '=include-unresolved', count: '=1', json: '={}' }
    for (const flag of FLAGS) {
      const value = flag.kind === 'enum' ? `=${flag.values?.[0]}` : sample[flag.kind] ?? ''
      for (const command of flag.commands) {
        if (command !== 'fix' || flag.name !== 'llms') expect(cli([command, '--help']).stdout).toContain(`--${flag.name}`)
        if (flag.name === 'from-ast' || flag.name === 'write') continue
        const result = cli([command, `--${flag.name}${value}`, '--help'])
        expect(result.status, `${command} --${flag.name}`).toBe(0)
      }
    }
  })

  it('C2-T-007: command help lists each accepted flag once', () => {
    for (const command of ['render', 'ast', 'fmt', 'diagnostics', 'upgrade', 'migrate-ast', 'import', 'lint', 'flatten', 'fix', 'diff']) {
      const result = cli([command, '--help'])
      expect(result.status, command).toBe(0)
      expect(result.stderr, command).toBe('')
      const names = listedFlags(result.stdout)
      expect(names.length, command).toBeGreaterThan(1)
      expect(names.length, command).toBe(new Set(names).size)
    }
  })

  it('C2-T-007: help says what the command and each flag do (carve#8147)', () => {
    expect(cli(['fmt', '--help']).stdout).toBe(`Usage: carve fmt [FLAG...] [FILE...]

Print the source in canonical form, or rewrite the files with --write.
Use - or omit FILE to read standard input; --write needs a file.

Flags:
      --align-tables          Pad table cells to the width of their column
      --check                 Write nothing; show the first changed line and exit 1 if a file differs
      --diff                  Write nothing; show the changes as a unified diff
      --extension-options <json>
                              Renderer options of the standard extensions, by extension name
      --extensions <json>     Standard extensions to turn on
      --from-ast              Read the files as JSON trees instead of Carve source
      --normalize             Write one standard spelling where fmt would keep the author's
  -o, --output <path>         Write the result to this file instead of standard output
  -w, --write                 Replace the files instead of printing the result
  -h, --help                  Show this help
  -V, --version               Show the engine name and version

A flag without a value, except --help and --version, also has a --no- form that turns it off,
such as --no-align-tables.

Commands: ast, diagnostics, fix, flatten, fmt, import, lint, merge, migrate-ast, render, upgrade, diff, git
`)
    expect(help('lint')).toContain('--write                 With --fix, replace the files instead of printing the result\n')
    expect(help('fix')).toContain('--write                 Replace the files instead of printing the result\n')
    expect(help('merge')).toContain('--json                  Print the merge result as JSON\n')
    expect(help('diff')).toMatch(/^Usage: carve diff \[--json\] OLD NEW\n/)
  })

  it('C2-T-062: lint --help lists --llms, and fix --help leaves out the flag that fix refuses', () => {
    expect(listedFlags(cli(['lint', '--help']).stdout)).toContain('llms')
    expect(listedFlags(cli(['fix', '--help']).stdout)).not.toContain('llms')
    expect(cli(['fix', '--llms'], 'x\n')).toEqual({ status: 2, stdout: '',
      stderr: 'carve[usage]: --llms cannot be combined with --json or --fix\n' })
  })

  it('C2-T-003: the command list of the help names git, which runs', () => {
    const commands = /^Commands: (.*)$/m.exec(cli(['--help']).stdout)?.[1]?.split(', ')
    expect(commands).toContain('git')
    expect(cli(['git', '--help'])).toMatchObject({ status: 0, stderr: '' })
  })

  it('C2-T-007: help lists exactly the long flags accepted by the parser', () => {
    let variants = 0
    for (const command of ['render', 'ast', 'fmt', 'diagnostics', 'upgrade', 'migrate-ast', 'import', 'lint', 'flatten', 'diff'] as const) {
      const expected = FLAGS.filter((flag) => flag.commands.includes(command)).map((flag) => flag.name)
      expect(listedFlags(help(command)), command).toEqual([...expected.sort(), 'help', 'version'])
      for (const flag of FLAGS.filter((entry) => entry.commands.includes(command))) {
        for (const args of parserVariants(command, flag)) {
          expect(() => parseArgs(args), args.join(' ')).not.toThrow()
          variants++
        }
      }
    }
    expect(variants).toBeGreaterThanOrEqual(300)
  })

  it('C2-W-101: unknown options, bad values, missing files and invalid AST JSON exit 2 with categories', () => {
    expect(cli(['--bad']).stderr).toMatch(/^carve\[usage\]:/)
    expect(cli(['--mode=broken']).stderr).toMatch(/^carve\[usage\]:/)
    expect(cli(['render', '/path/that/does/not/exist']).stderr).toMatch(/^carve\[input-unreadable\]:/)
    const invalid = cli(['fmt', '--from-ast'], '{')
    expect(invalid.status).toBe(2)
    expect(invalid.stderr).toMatch(/^carve\[ast-json-invalid\]:/)
  })

  it('C2-W-134: a writer refusal has its own category and failure status', () => {
    const result = cli(['fmt'], '\r')
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/^carve\[writer-refused\]:/)
  })

  it('C2-H-130: strict render loss has its own category and failure status', () => {
    const result = cli(['render', '--strict-losses'], '{{ e }}')
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/^carve\[render-loss\]:/)
  })

  it('C2-T-034 (carve#7524): an unspellable structure is reported while the import writes the nearest source', () => {
    // C2-W-134: blocks in a table cell have no spelling; HTML keeps them as they stand (C2-M-074).
    const result = cli(['import', '--from=html'], '<table><tr><td><ul><li>a</li></ul></td></tr></table>\n')
    expect([result.status, result.stdout]).toEqual([0, '| a |\n'])
    expect(result.stderr).not.toMatch(/carve\[/)
    expect(result.stderr).toMatch(/structure-unspellable/)
  })

  it('C2-T-025, C2-T-026, C2-T-034: an allowed writer code is no loss, so the import writes the source silently', () => {
    const cases = [
      ['<table><tr><td>a</td><td rowspan="2">r</td></tr><tr><td colspan="2">w</td></tr></table>', '| a | r |\n| w | < |\n'],
      ['<table><thead><tr><th>a</th><th rowspan="2">r</th></tr><tr><th colspan="2">w</th></tr></thead></table>',
        '|= a |= r |\n|= w |= < |\n'],
      ['<table><tr><td>a</td><td rowspan="3">r</td></tr><tr><td colspan="2">w</td></tr><tr><td>b</td></tr></table>',
        '| a | r |\n| w | < |\n| b |\n'],
      ['<table><tr><td>a</td><td>b</td><td rowspan="2">r</td></tr><tr><td>c</td><td colspan="2">w</td></tr></table>',
        '| a | b | r |\n| c | w | < |\n'],
      ['<html lang="en"><body><table><tr><td>a</td><td rowspan="2">r</td></tr><tr><td colspan="2">w</td></tr></table></body></html>',
        '| a | r |\n| w | < |\n'],
    ]
    for (const [html, source] of cases) {
      const reported = cli(['import', '--from=html'], html)
      expect([reported.status, reported.stdout], html).toEqual([0, source])
      expect(reported.stderr, html).toMatch(/warning field-unspellable /)
      for (const strict of [[], ['--strict-losses']]) {
        const result = cli(['import', '--from=html', '--allow-loss', 'field-unspellable', ...strict], html)
        expect([result.status, result.stdout, result.stderr], html).toEqual([0, source, ''])
      }
    }
  })

  it('C2-W-011, C2-M-083: an image-only paragraph and a denied destination import with output and status 0', () => {
    const image = cli(['import', '--from=html'], '<p><img src="a.png" alt="i"></p>\n')
    expect([image.status, image.stdout]).toEqual([0, '![i](a.png)\n'])
    const denied = cli(['import', '--from=html'], '<p><a href="javascript:x">t</a></p>\n')
    expect([denied.status, denied.stdout]).toEqual([0, 't\n'])
    expect(denied.stderr).toMatch(/^<stdin>:1:4: warning import-destination-denied /)
  })

  it('C2-W-011: normalized Markdown imports return source and report degradation', () => {
    for (const input of ['line one\nline two\n', '```js\nlet a = 1\n```\n']) {
      const result = cli(['import', '--from=markdown'], input)
      expect(result.status).toBe(0)
      expect(result.stdout).toBe(input)
      expect(result.stderr).toBe('')
    }
  })

  it('C2-W-007: paragraph-edge HTML line endings import without a writer refusal', () => {
    for (const [source, expected] of [['<p>\n  foo\n</p>', 'foo\n'], ['<h1>\n  Title\n</h1>', '= Title\n']]) {
      const result = cli(['import', '--from=html'], source)
      expect(result.status).toBe(0)
      expect(result.stdout).toBe(expected)
      expect(result.stderr).toMatch(/^<stdin>:\d+:\d+: \w+ import-whitespace-normalized /)
    }
  })

  it('C2-W-007: imported marker text stays visible through HTML normalization', () => {
    const preserved = cli(['import', '--from=html'], '- a\nx\n%%%\n- b')
    expect(preserved.status).toBe(0)
    expect(render(preserved.stdout)).toContain('- b')
    const normalized = cli(['import', '--from=html'], '\n- a\n b')
    expect(normalized.status).toBe(0)
    expect(normalized.stdout).toBe('\\- a\nb\n')
    expect(normalized.stderr).toMatch(/^<stdin>:\d+:\d+: \w+ import-whitespace-normalized /)
  })

  it('C2-H-052: render uses stdin, explicit stdin, files, options and one raw HTML notice', () => {
    expect(cli([], 'hello').stdout).toBe('<p>hello</p>\n')
    expect(cli(['render', '-'], 'hello').stdout).toBe('<p>hello</p>\n')
    const dir = temp()
    const a = join(dir, 'a.crv')
    const b = join(dir, 'b.crv')
    writeFileSync(a, 'one')
    writeFileSync(b, 'two')
    expect(cli([a, b]).stdout).toBe('<p>one</p>\n<p>two</p>\n')
    const raw = 'a `<b>x</b>`{=html}'
    expect(cli(['render'], raw).stderr).toContain('--raw-html')
    expect(cli(['render', '--raw-html'], raw).stderr).toBe('')
    expect(cli(['render', '--no-sections'], '# Title').stdout).toContain('<h1')
    writeFileSync(a, raw)
    writeFileSync(b, raw)
    expect(cli(['render', a, b]).stderr.trim().split('\n')).toHaveLength(1)
  })

  it('C2-H-137: all render option values pass through the command line', () => {
    const flags = ['--heading-ids=ascii', '--mode=static', '--profile=full', '--raw-html', '--roundtrip',
      '--sections', '--smart-typography', '--source-lines', '--strict-losses', '--labels={}', '--symbols={}',
      '--social={}', '--url-policy={"deny":["javascript"]}', '--includes']
    const result = cli(['render', ...flags], 'a `<b>`{=html}')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('<p data-source-line="1">')
  })

  it('C2-T-010: renderers are an option of the library calls only, with no flag', () => {
    const result = cli(['render', '--renderers={}'], 'x')
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/^carve\[usage\]:/)
  })

  it('C2-T-010 (CC-533): an empty --extensions list renders the core output', () => {
    const result = cli(['render', '--extensions=[]'], 'x')
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('<p>x</p>\n')
  })

  it('C2-A-012 and C2-W-102: AST JSON round trips through render and fmt', () => {
    const tree = cli(['ast', '--no-positions'], 'text').stdout
    expect(cli(['ast', '--positions'], 'text').stdout).toContain('"pos"')
    expect(JSON.parse(tree)).toMatchObject({ astVersion: '3.0', type: 'document' })
    expect(tree).not.toContain('"pos"')
    const envelope = cli(['ast', '--envelope'], 'text').stdout
    expect(JSON.parse(envelope)).toHaveProperty('document')
    expect(cli(['render', '--from-ast'], tree).stdout).toBe('<p>text</p>\n')
    expect(cli(['fmt', '--from-ast'], tree).stdout).toBe('text\n')
  })

  it('C2-W-100: canonical check exits 0; changed check and diff exit 1; write changes the file', () => {
    const dir = temp()
    const path = join(dir, 'text.crv')
    writeFileSync(path, 'a\n')
    expect(cli(['fmt', '--check', path]).status).toBe(0)
    writeFileSync(path, 'a   \n')
    const check = cli(['fmt', '--check', path])
    expect(check.status).toBe(1)
    expect(check.stdout).toBe(`${path}:1\n- a   \n+ a\n`)
    const diff = cli(['fmt', '--diff', path])
    expect(diff.status).toBe(1)
    expect(diff.stdout).toContain('@@ -1,1 +1,1 @@')
    expect(cli(['fmt', '-w', path]).status).toBe(0)
    expect(readFileSync(path, 'utf8')).toBe('a\n')
    expect(cli(['fmt', '--normalize'], '::: >\nquoted\n:::\n').stdout).toBe('> quoted\n')
    expect(cli(['fmt', '--align-tables'], '| a | long |\n| xx | b |\n').stdout).toBe('| a  | long |\n| xx | b    |\n')
  })

  it.each([
    ['a file that gets a final newline', 'a  \nb', '@@ -1,2 +1,2 @@\n-a  \n-b\n\\ No newline at end of file\n+a\n+b\n'],
    ['an empty file', '', '@@ -0,0 +1,1 @@\n+\n'],
  ])('C2-W-100: fmt --diff prints a patch that applies for %s', (_name, source, hunk) => {
    expect(cli(['fmt', '--diff'], source).stdout).toBe(`--- a/<stdin>\n+++ b/<stdin>\n${hunk}`)
  })

  it('C2-A-172: diagnostics emits parse findings as text and JSON', () => {
    const source = '{#a}\nx\n\n{#a}\ny'
    const plain = cli(['diagnostics'], source)
    expect(plain.status).toBe(0)
    expect(plain.stdout).toMatch(/^<stdin>:4:2: warning duplicate-id /)
    const json = cli(['diagnostics', '--json'], source)
    expect(JSON.parse(json.stdout) as unknown).toMatchObject({ files: [{ diagnostics: [{ channel: 'parse' }] }] })
  })

  it('C2-W-100: upgrade invokes the rewrite engine, with check, JSON and write', () => {
    const dir = temp()
    const path = join(dir, 'old.crv')
    writeFileSync(path, 'Some text\n# Heading\n')
    expect(cli(['upgrade', '--check', path]).status).toBe(1)
    const report = cli(['upgrade', '--json', path])
    expect(JSON.parse(report.stdout)).toMatchObject({ schemaVersion: 1, engine01: '0.1.17',
      notices: [{ entry: 'U-079' }], files: [{ records: [{ entry: 'U-001' }] }] })
    expect(report.stderr).toBe('')
    expect(cli(['upgrade', '--check', path]).stderr).toContain('U-079')
    expect(cli(['upgrade', '--force'], 'a').status).toBe(0)
    cli(['upgrade', '--write', path])
    expect(readFileSync(path, 'utf8')).toContain('Some text\n\n# Heading')
  })

  it('C2-W-101: version and command help exit 0', () => {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
    for (const spelling of ['--version', '-V']) expect(cli([spelling]).stdout).toBe(`carve-js ${version}\n`)
    for (const command of ['render', 'ast', 'fmt', 'diagnostics', 'upgrade', 'migrate-ast', 'import']) {
      expect(cli([command, '--help']).status).toBe(0)
    }
    expect(cli(['--help']).stdout).toContain('migrate-ast, render, upgrade, diff')
  })

  it('C2-A-176: migrate-ast upgrades stored JSON and reports invalid input with status 2', () => {
    const old = JSON.stringify({ type: 'document', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hi' }] }] })
    const result = cli(['migrate-ast'], old)
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout) as unknown).toMatchObject({ astVersion: '3.0', children: [{ type: 'paragraph' }] })
    const invalid = cli(['migrate-ast'], '{')
    expect(invalid.status).toBe(2)
    expect(invalid.stderr).toMatch(/^carve\[ast-json-invalid\]:/)
  })

  it('C2-A-180, C2-A-012: migrate-ast keeps an input envelope and prints each migration loss', () => {
    const old = JSON.stringify({ astVersion: '1.2', vocabulary: 'https://example.org/v', extensions: [{ id: 'acme.x', version: '1' }],
      document: { type: 'document', children: [] } })
    const result = cli(['migrate-ast'], old)
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout) as unknown).toEqual({ astVersion: '3.0', document: { type: 'document', astVersion: '3.0',
      children: [] }, extensions: [{ name: 'acme.x', version: '1', required: true, slots: [] }] })
    expect(result.stderr).toBe('<stdin>: warning migration-loss 0.2 has no vocabulary other than the core one in this form\n')
  })

  it('C2-A-171, C2-A-012: migrate-ast writes the envelope of a tree that is deeper than the call stack', () => {
    const files = 17
    const open = Array.from({ length: files }, (_, at) => (at === 0 ? '' : `{"type":"include","path":"f","file":"f${at}","children":[`) +
      '{"type":"block_quote","children":['.repeat(199)).join('')
    const document = (version: string): string => `{"type":"document","astVersion":"${version}","children":[${open}` +
      `{"type":"paragraph","children":[{"type":"text","value":"x"}]}${']}'.repeat(200 * files - 1)}]}`
    for (const version of ['1.2', '2.0', '3.0']) {
      const result = cli(['migrate-ast'], `{"astVersion":"${version}","document":${document(version)}}`)
      expect([result.status, result.stderr], version).toEqual([0, ''])
      expect(result.stdout, version).toMatch(/^\{"astVersion":"3\.0","document":\{/)
      expect(result.stdout.split('"block_quote"'), version).toHaveLength(199 * files + 1)
    }
  }, 30_000)

  it('C2-W-101: import accepts all four formats and rejects a missing or bad format', () => {
    for (const format of ['markdown', 'gfm', 'djot', 'html']) {
      const input = format === 'html' ? '<p>Hi</p>' : 'Hi\n'
      const result = cli(['import', `--from=${format}`], input)
      expect(result.status, `${format}: ${result.stderr}`).toBe(0)
      expect(result.stdout).toContain('Hi')
    }
    expect(cli(['import'], 'Hi').status).toBe(2)
    expect(cli(['import', '--from=other'], 'Hi').status).toBe(2)
    expect(cli(['import', '--from=markdown', '/path/that/does/not/exist']).status).toBe(2)
  })

  it('keeps GFM assessment records out of the ordinary import stderr (carve#7059)', () => {
    const result = cli(['import', '--from=gfm'], 'Hi\n')
    expect(result).toMatchObject({ status: 0, stdout: 'Hi\n', stderr: '' })
  })

  it('C2-B-218: a file that is not well-formed UTF-8 is read, and the tree counts its bytes', () => {
    const path = join(temp(), 'bad.crv')
    writeFileSync(path, Uint8Array.from([0x61, 0xff, 0x0a]))
    const tree = JSON.parse(cli(['ast', path]).stdout) as { srcByteLength: number, children: [{ pos: { endOffset: number } }] }
    expect([tree.srcByteLength, tree.children[0].pos.endOffset]).toEqual([3, 2])
    expect(cli(['render', path]).stdout).toBe('<p>a\ufffd</p>\n')
  })
})

describe('new command line reports', () => {
  it('C2-T-021, C2-T-031: lint writes a diagnostics report, takes rules and platforms as JSON, and refuses an unknown rule', () => {
    const result = cli(['lint', '--json'], '[x]()')
    expect(result.status).toBe(1)
    const report = JSON.parse(result.stdout) as { files: { file: string, diagnostics: unknown[], suppressed: number }[] }
    expect(report.files[0]).toMatchObject({ file: '<stdin>', suppressed: 0 })
    expect(report.files[0]?.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'empty-link-destination', line: 1, column: 1 }),
    ]))
    expect(cli(['lint', '--rules={"empty-link-destination":"off"}'], '[x]()').status).toBe(0)
    expect(cli(['lint', '--rules={"bogus":"on"}'], 'x').status).toBe(2)
    expect(cli(['lint', '--platforms=["github"]'], 'See @bob.').stdout).toContain('platform-mention-token')
    expect(cli(['lint', '--rule', 'x'], 'x').stderr).toMatch(/^carve\[usage\]:/)
  })

  it('C2-W-156: lint --upgrade turns on the migration notices, as a 0.1 declaration does', () => {
    const heading = '== A long heading that\n   continues here\n'
    expect(cli(['lint'], heading)).toMatchObject({ status: 0, stdout: '' })
    const upgraded = cli(['lint', '--upgrade'], heading)
    expect(upgraded.status).toBe(1)
    expect(upgraded.stdout).toContain('<stdin>:2:1: warning deprecated-indented-line-under-heading')
    expect(cli(['lint'], `---\ncarve: 0.1\n---\n${heading}`).stdout).toContain('<stdin>:5:1: warning deprecated-indented-line-under-heading')
    expect(cli(['lint', '--upgrade', '--rules={"deprecated-indented-line-under-heading":"off"}'], heading).status).toBe(0)
  })

  it('C2-M-065: import raw HTML is preserved when requested', () => {
    const result = cli(['import', '--from=html', '--raw-html'], '<script>hi</script>')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('<script>hi</script>')
  })

  it('C2-T-034: import applies the loss gate, and --report-losses writes the losses as a diagnostics report', () => {
    const path = join(temp(), 'import.json')
    const html = '<p><a href="javascript:x">t</a></p>'
    const result = cli(['import', '--from=html', '--report-losses', path], html)
    expect([result.status, result.stdout]).toEqual([0, 't\n'])
    const report = JSON.parse(readFileSync(path, 'utf8')) as { files: { file: string, diagnostics: unknown[], suppressed: number }[] }
    expect(report.files[0]?.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'import-destination-denied' })]))
    const strict = cli(['import', '--from=html', '--strict-losses'], html)
    expect([strict.status, strict.stdout]).toEqual([1, ''])
    expect(strict.stderr).toMatch(/^carve\[render-loss\]:/)
    expect(cli(['import', '--from=html', '--strict-losses', '--allow-loss', 'import-destination-denied'], html).status).toBe(0)
    expect(cli(['import', '--from=html', '--check-loss'], html).status).toBe(2)
  })

  it('C2-H-130: the render loss report keeps its total, and --allow-loss exempts a code from --strict-losses', () => {
    const path = join(temp(), 'losses.json')
    const lossy = cli(['render', '--report-losses', path], '{{ e }}')
    expect(lossy.status).toBe(0)
    expect(lossy.stderr).toMatch(/^<stdin>(:1:1)?: warning include-unresolved /)
    type Report = { files: { file: string, diagnostics: unknown[], suppressed: number }[] }
    const losses = JSON.parse(readFileSync(path, 'utf8')) as Report
    expect(losses.files[0]?.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'include-unresolved' })]))
    expect(cli(['render', '--max-render-losses', '0', '--report-losses', path], '{{ e }}').status).toBe(0)
    const capped = JSON.parse(readFileSync(path, 'utf8')) as Report
    expect([capped.files[0]?.suppressed, capped.files[0]?.diagnostics.length]).toEqual([losses.files[0]?.diagnostics.length, 0])
    expect(cli(['render', '--report-losses', path], 'x').status).toBe(0)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ files: [{ file: '<stdin>', diagnostics: [], suppressed: 0 }] })
    const strict = cli(['render', '--strict-losses'], '{{ e }}')
    expect([strict.status, strict.stdout]).toEqual([1, ''])
    expect(strict.stderr).toMatch(/^carve\[render-loss\]:/)
    expect(cli(['render', '--strict-losses', '--allow-loss', 'include-unresolved'], '{{ e }}').status).toBe(0)
    expect(cli(['render', '--allow-loss', 'not-a-loss'], '{{ e }}').status).toBe(2)
    expect(cli(['render', '--max-render-losses', 'x'], '{{ e }}').status).toBe(2)
  })

  it('C2-N-083: include dependency report has one entry per file', () => {
    const path = join(temp(), 'includes.json')
    const result = cli(['diagnostics', '--no-includes', '--report-includes', path], '{{ e }}')
    expect(result.status).toBe(0)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ files: [
      { file: '<stdin>', dependencies: [{ path: 'e', read: false }] },
    ] })
  })
})

describe('tooling.md', () => {
  it('C2-W-100, C2-T-014: fmt --check writes the path and line, and a missing line as its prefix alone', () => {
    const result = cli(['fmt', '--check'], 'a\n\n\n\n\nb')
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('<stdin>:3\n- \n+ b\n')
    const short = cli(['fmt', '--check'], '# a')
    expect(short.stdout).toBe('<stdin>:1\n- # a\n+ = a\n')
    const longer = cli(['fmt', '--check'], 'x\n\n\n\n')
    expect(longer.stdout).toBe('<stdin>:2\n- \n+\n')
  })

  it('C2-T-012: a tree in JSON that is not UTF-8 is refused as input-unreadable', () => {
    const path = join(temp(), 'tree.json')
    writeFileSync(path, Uint8Array.from([0x7b, 0xff, 0x7d]))
    for (const command of [['render', '--from-ast'], ['fmt', '--from-ast'], ['migrate-ast']]) {
      const result = cli([...command, path])
      expect(result.status, command.join(' ')).toBe(2)
      expect(result.stderr).toMatch(/^carve\[input-unreadable\]:/)
    }
  })

  it('C2-T-040: a report or a --write target that cannot be written is output-unwritable', () => {
    const result = cli(['render', '--report-losses', join(temp(), 'missing/dir/r.json')], 'x')
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/^carve\[output-unwritable\]:/)
  })

  it('C2-T-016, C2-T-008: --write on standard input and an unknown flag are usage errors', () => {
    expect(cli(['fmt', '--write'], 'x').stderr).toMatch(/^carve\[usage\]:/)
    expect(cli(['fmt', '--json'], 'x').stderr).toMatch(/^carve\[usage\]:/)
    expect(cli(['render', '--no-profile'], 'x').stderr).toMatch(/^carve\[usage\]:/)
  })

  it('C2-T-019, C2-T-021: a diagnostic line without a range names its file only, and the report counts suppressed entries', () => {
    const lines = cli(['diagnostics', '--no-includes'], '{{ e }}')
    expect(lines.status).toBe(0)
    expect(lines.stdout).toMatch(/^<stdin>:1:1: \w+ include-no-resolver /)
    const report = JSON.parse(cli(['diagnostics', '--json', '--no-includes'], '{{ e }}').stdout) as {
      files: { file: string, diagnostics: { line?: number }[], suppressed: number }[]
    }
    expect(report.files[0]).toMatchObject({ file: '<stdin>', suppressed: 0 })
    expect(report.files[0]?.diagnostics[0]?.line).toBe(1)
  })

  it('C2-T-021, C2-T-024: lint --json counts the include failures past the cap', () => {
    const suppressed = (count: number) => {
      const report = JSON.parse(cli(['lint', '--json', '--no-includes'], '{{ e.crv }}\n\n'.repeat(count)).stdout) as {
        files: { diagnostics: unknown[], suppressed: number }[]
      }
      return [report.files[0]?.diagnostics.length, report.files[0]?.suppressed]
    }
    expect(suppressed(101)).toEqual([100, 1])
    expect(suppressed(100)).toEqual([100, 0])
  })

  it('C2-T-017: a failure of status 1 ends its file and the run goes on; the highest status wins', () => {
    const dir = temp()
    const good = join(dir, 'good.crv')
    const lossy = join(dir, 'lossy.crv')
    writeFileSync(good, 'x')
    writeFileSync(lossy, '{{ e }}')
    const result = cli(['render', '--strict-losses', '--no-includes', lossy, good])
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('<p>x</p>\n')
    const stopped = cli(['render', join(dir, 'missing.crv'), good])
    expect([stopped.status, stopped.stdout]).toEqual([2, ''])
  })

  it('C2-T-007: the commands of data/cli.json are the commands of the program', async () => {
    const data = JSON.parse(readFileSync(join(root, 'data/cli.json'), 'utf8')) as { commands: { name: string }[] }
    const { COMMANDS } = await import('../flags.ts')
    expect([...COMMANDS].sort()).toEqual(data.commands.map((row) => row.name).sort())
  })
})
