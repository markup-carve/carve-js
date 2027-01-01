/** A leading Djot site envelope is source metadata, outside the HTML bridge. Mask it to keep source offsets. */
const ENVELOPE = /^\uFEFF?---(?:[ \t]+yaml)?[ \t]*(?:\r\n?|\n)(?:[^\r\n]*(?:\r?\n|\r(?!\n)))*?---[ \t]*(?:\r\n?|\n|$)/iu
const YAML_KEY = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s\-[{"'#][^:\r\n]*):(?:[ \t]|$)/u
const YAML_COLLECTION = /^(?:[-?](?:[ \t].*|$)|\{(?:.*:.*)?\}|\[.*\])(?:[ \t]*#.*)?$/u

export function siteFrontmatter(input: string): { body: string, value: string, end: number } | undefined {
  const envelope = ENVELOPE.exec(input)?.[0]
  if (envelope === undefined) return undefined
  const lines = envelope.split(/\r\n?|\n/u)
  if (lines.at(-1) === '') lines.pop()
  const opener = lines.shift() ?? ''
  lines.pop()
  const first = lines.find(line => line.trim() !== '' && !line.trimStart().startsWith('#'))?.trimStart()
  if (!/---[ \t]+yaml[ \t]*$/iu.test(opener) &&
    (first === undefined ? !lines.some(line => line.trimStart().startsWith('#')) :
      !YAML_KEY.test(first) && !YAML_COLLECTION.test(first))) return undefined
  return { body: envelope.replace(/[^\r\n]/gu, ' ') + input.slice(envelope.length),
    value: lines.length > 0 ? `${lines.join('\n')}\n` : '', end: envelope.replace(/(?:\r\n?|\n)$/u, '').length }
}
