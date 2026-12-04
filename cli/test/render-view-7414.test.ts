import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const main = join(import.meta.dirname, '../main.ts')
const source = '{$v}: X\n\n{{ $v }}\n'

function cli(args: readonly string[]): { status: number | null, stdout: string, stderr: string } {
  const result = spawnSync(process.execPath, [main, ...args], { input: source, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('C2-T-054: ast render view', () => {
  it('keeps origin.use under --no-positions while removing node positions', () => {
    const positioned = cli(['ast', '--view', 'render'])
    expect(positioned.status).toBe(0)
    const positionedView = JSON.parse(positioned.stdout) as { children: { pos?: { startLine: number } }[] }
    expect(positionedView.children[1]?.pos?.startLine).toBe(3)
    const result = cli(['ast', '--view', 'render', '--no-positions'])
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    const view = JSON.parse(result.stdout) as { children: { pos?: unknown, origin?: { use: { startLine: number } } }[] }
    expect(view.children.every((node) => node.pos === undefined)).toBe(true)
    expect(view.children[1]?.origin?.use.startLine).toBe(3)
  })

  it('rejects a render-view envelope while parsed AST remains the default', () => {
    expect(cli(['ast', '--view', 'render', '--envelope']).status).toBe(2)
    const parsed = cli(['ast'])
    expect(parsed.status).toBe(0)
    const tree = JSON.parse(parsed.stdout) as { children: { type: string }[] }
    expect(tree.children[1]?.type).toBe('snippet_use')
  })

  it('strips positions from a wide view without an argument limit', () => {
    const result = spawnSync(process.execPath, [main, 'ast', '--view', 'render', '--no-positions'], {
      input: '= h\n'.repeat(130_000), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    })
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    const view = JSON.parse(result.stdout) as { children: { pos?: unknown }[] }
    expect(view.children).toHaveLength(130_000)
    expect(view.children[0]?.pos).toBeUndefined()
  }, 60_000)
})
