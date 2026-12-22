// Match code by the structure the writer receives, including renderer-produced
// copies. Each emitted occurrence still has its own callback and default HTML.
import { treeKey } from './ast-json.ts'
import { CarveOptionError, type CodeBlockRenderer } from './options.ts'
import { escapeText } from './html-attributes.ts'
import { outputKey } from './html-placement.ts'

type Code = Parameters<CodeBlockRenderer>[0]

let marker: string | undefined

export function comparableCode(html: string): string {
  if (!marker || !html.includes(marker)) return html
  return html.replace(new RegExp('(' + marker + '[0-9]+-[0-9]+)-[0-9]+/>', 'g'), '$1/>')
}

// Only the final diff invokes the host, in output order. Self-closing tags
// keep the layout stack unchanged when a fragment moves to a new depth.
export class DiffHighlights {
  private readonly prefix = (marker ??= '<carve-slot-' + outputKey() + '-') + outputKey() + '-'
  private readonly keys = new Map<string, number>()
  private readonly calls: (() => string)[] = []
  readonly live: CodeBlockRenderer
  readonly deleted: CodeBlockRenderer

  constructor(render: CodeBlockRenderer, inert: (html: string) => string) {
    this.live = this.channel(render)
    this.deleted = this.channel(render, inert)
  }

  private channel(render: CodeBlockRenderer, inert?: (html: string) => string): CodeBlockRenderer {
    return (node, html) => {
      const key = treeKey(node)
      const id = this.keys.get(key) ?? this.keys.size
      this.keys.set(key, id)
      const index = this.calls.push(() => highlight(render, node, html, inert)) - 1
      return this.prefix + id + '-' + index + '/>'
    }
  }

  fill(html: string): string {
    return html.replace(new RegExp(this.prefix + '[0-9]+-([0-9]+)/>', 'g'), (token: string, index: string) =>
      this.calls[Number(index)]?.() ?? token)
  }
}

function highlight(render: CodeBlockRenderer, node: Code, html: string, inert?: (html: string) => string): string {
  const value = render(node, html)
  if (value === undefined || value === null) return inert ? inert(html) : html
  if (typeof value !== 'string') throw new CarveOptionError('codeBlockRenderer', 'returned a value that is neither text nor nothing')
  return inert ? escapeText(value) : value
}
