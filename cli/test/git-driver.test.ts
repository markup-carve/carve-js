import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { format } from '../../src/index.ts'

const command = process.env['CARVE_CLI_TEST_ENTRY'] ?? join(import.meta.dirname, '../main.ts')
const file = 'chapter one.crv'

function repository() {
  const cwd = mkdtempSync(join(tmpdir(), 'carve git '))
  function git(...args: string[]) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
    expect(result.status, result.stderr).toBe(0)
    return result.stdout
  }
  function driver(...args: string[]) {
    return spawnSync(process.execPath, [command, 'git', ...args], { cwd, encoding: 'utf8' })
  }
  function save(source: string, name = file) { writeFileSync(join(cwd, name), source) }
  function read() { return readFileSync(join(cwd, file), 'utf8') }
  git('init', '-q', '-b', 'trunk')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  const cli = `"${process.execPath}" "${command}" git`
  git('config', 'diff.carve.command', cli + ' diff')
  git('config', 'merge.carve.driver', cli + ' merge --markers %O %A %B %P')
  save('*.crv diff=carve merge=carve\n', '.gitattributes')
  return { cwd, git, driver, save, read }
}

it('compares added, wrapped, changed and deleted files through Git', () => {
  const { git, save } = repository()
  save('one two\n')
  git('add', '.')
  expect(git('diff', '--cached', '--', file)).toContain('add "/children/0"')
  git('commit', '-qm', 'base')
  save('one\ntwo\n')
  expect(git('diff')).toBe('')
  save('one three\n')
  expect(git('diff')).toContain('three')
  git('add', '.')
  git('update-index', '--force-remove', file)
  expect(git('diff', '--cached')).toContain('remove "/children/0"')
})

const messy = '#   Title\n\nBody\n'
it.each([
  ['a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nC\n', 'A\nb\nC\n'],
  ['one two\n', 'one\ntwo\n', 'one three\n', 'one three\n'],
  ['- one\n  - two\n', '- one\n   - two\n', '- one\n  - three\n', '- one\n  - three\n'],
  [messy, format(messy), '#   Title\n\nEdited\n', format('#   Title\n\nEdited\n')],
  ['a\n\nb\n', 'A\n\nb\n', 'a\n\nB\n', 'A\n\nB\n'],
  ['a\n', 'b\n', 'c\n', '<<<<<<< ours\nb\n=======\nc\n>>>>>>> theirs\n'],
])('merges %j through a real Git repository', (base, ours, theirs, expected) => {
  const { cwd, git, save, read } = repository()
  save(base)
  git('add', '.')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'topic')
  save(theirs)
  git('commit', '-qam', 'theirs')
  git('checkout', '-q', 'trunk')
  save(ours)
  git('commit', '-qam', 'ours')
  const result = spawnSync('git', ['merge', '--no-edit', 'topic'], { cwd, encoding: 'utf8' })
  const conflict = expected.startsWith('<<<<<<<')
  expect(result.status, result.stderr).toBe(conflict ? 1 : 0)
  expect(read()).toBe(expected)
  if (conflict) {
    expect(git('show', ':2:' + file)).toBe(ours)
    expect(git('diff', '--cached')).toContain('Unmerged path')
  }
})

it('prints the help of diff and merge, and takes any other single path of diff as unmerged', () => {
  const { driver } = repository()
  for (const args of [['--help'], ['-h'], ['diff', '--help'], ['diff', '-h'], ['merge', '--help'], ['merge', '-h']]) {
    const { status, stdout, stderr } = driver(...args)
    expect({ status, stderr }, args.join(' ')).toEqual({ status: 0, stderr: '' })
    expect(stdout).toMatch(/^Usage: carve git diff PATH /)
  }
  expect(driver('diff', file).stdout).toBe(`Unmerged path ${JSON.stringify(file)}\n`)
})

it('records an unmerged file that is named like the help flag', () => {
  const { cwd, git, save } = repository()
  save('* diff=carve\n', '.gitattributes')
  const blob = git('hash-object', '-w', '.gitattributes').trim()
  const stages = [1, 2, 3].map((stage) => `100644 ${blob} ${stage}\t--help\n`).join('')
  expect(spawnSync('git', ['update-index', '--index-info'], { cwd, input: stages }).status).toBe(0)
  expect(git('diff', '--cached')).toContain('Unmerged path "--help"')
})

it('preserves our bytes on no-op, conflict and driver failure', () => {
  const { driver, save, read } = repository()
  save('a\n', 'base')
  save('one\ntwo\r\n')
  save('one two\n', 'other')
  const args = ['merge', 'base', file, 'other', '--help']
  expect(driver(...args).status).toBe(0)
  save('', 'other')
  const conflict = driver(...args)
  expect(conflict.status).toBe(1)
  expect(conflict.stderr).toContain('delete-edit')
  expect(driver('merge', 'base', file, 'missing').status).toBe(2)
  expect(read()).toBe('one\ntwo\r\n')
})

it('escapes paths, limits previews and keeps authored changes visible', () => {
  const { driver, save } = repository()
  save('one two\n')
  for (const source of ['one\\\ntwo', '{.lead}\none two', '[one](url) two', 'two one', 'x'.repeat(500)]) {
    save(source, 'after')
    const result = driver('diff', '--help\nfile', file, '.', '.', 'after', '.', '.')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('diff --carve "--help\\nfile"')
    expect(result.stdout).not.toContain('x'.repeat(161))
  }
  expect(driver('diff', '--json', 'extra').status).toBe(2)
})

it('accepts Git rename metadata and keeps structural comment boundaries', () => {
  const { git, save, driver, cwd, read } = repository()
  save('![a](url)\n%% note\n\nBody\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('mv', file, 'new name.crv')
  save('![a](url)\n%% note\n\nEdited\n', 'new name.crv')
  git('add', '.')
  expect(git('diff', '--cached', '-M')).toContain('-> "new name.crv"')
  save('unchanged')
  writeFileSync(join(cwd, 'invalid'), Buffer.from([255]))
  expect(driver('merge', file, file, 'invalid').status).toBe(2)
  expect(read()).toBe('unchanged')
  expect(driver('-h').stdout).toContain('Usage:')
  expect(driver('-V').stdout).toContain('carve-js')
})

it.each([
  ['one *x* two\nthree\n', 'one *x* [two](a)\nthree\n', 'one\n*three*\n'],
  ['one *x* two\nthree\n', 'one\n*three*\n', 'one *x* [two](a)\nthree\n'],
  ['one two\n', 'one\nred\n', 'one\nblue\n'],
  ['one\ntwo\n', 'one\n[two](a)\n', 'one\n[two](b)\n'],
  ['one two\n', 'one red\n', 'one\n[two](b)\n'],
  ['> one\n> two\n', '> one\n> *red*\n', '> one\n> /blue/\n'],
])('conflicts on competing replacements of %j with or without markers', (base, ours, theirs) => {
  const { driver, save, read } = repository()
  save(base, 'base')
  save(ours)
  save(theirs, 'other')
  const files = ['base', file, 'other', file]
  expect(driver('merge', ...files).status).toBe(1)
  expect(read()).toBe(ours)
  expect(driver('merge', '--markers', ...files).status).toBe(1)
  expect(read()).toBe(`<<<<<<< ours\n${ours}=======\n${theirs}>>>>>>> theirs\n`)
})

it.each([
  ['a\nb\nc\n\none two\n', 'A\nb\nc\n\none\ntwo\n', 'a\nb\nC\n\none three\n', 'A\nb\nC\n\none three\n'],
  ['a\nb\nc\n', 'A\nb\nc\n', 'a\nb\n', 'A\nb\n'],
  ['a\nb\n', 'a\n', 'A\nb\n', 'A\n'],
  ['a\nb\n', 'ab\n', 'a\nB\n', 'aB\n'],
  ['a\nb *x* c d\n', 'A b *x* c\nd\n', 'a\nb *x* c d more\n', 'A b *x* c d more\n'],
  ['a\nb *x\ny*\n', 'A\nb *X\ny*\n', 'a\nB *x\nY*\n', 'A\nB *X\nY*\n'],
  ['one\ntwo\n', 'ONE\ntwo\n', 'one\n[two](b)\n', 'ONE\n[two](b)\n'],
])('combines independent edits locally in %j', (base, ours, theirs, expected) => {
  const { driver, save, read } = repository()
  save(base, 'base')
  save(ours)
  save(theirs, 'other')
  const result = driver('merge', '--markers', 'base', file, 'other', file)
  expect(result.status, result.stderr).toBe(0)
  expect(read()).toBe(expected)
})
