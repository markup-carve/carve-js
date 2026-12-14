import { CarveOptionError } from '../../src/options.ts'

/** C2-M-121: a caller's class for a supported HTML text alignment. */
export type AlignmentClasses = Readonly<Partial<Record<'left' | 'center' | 'right', string>>>

/** Refuse an option shape before parsing HTML, including unknown alignment names. */
export function validateAlignmentClasses(value: AlignmentClasses | undefined): void {
  if (value === undefined) return
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new CarveOptionError('alignmentClasses', 'not a map')
  }
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new CarveOptionError('alignmentClasses', 'not a plain map')
  }
  for (const [alignment, name] of Object.entries(value)) {
    if (!['left', 'center', 'right'].includes(alignment) || typeof name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(name)) {
      throw new CarveOptionError('alignmentClasses', `invalid entry ${alignment}`)
    }
  }
}

interface Declaration { name: string, value: string, important: boolean, text: string }

const trim = (value: string): string => value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
const lower = (value: string): string => value.replace(/[A-Z]/g, letter => letter.toLowerCase())

function declarations(style: string): Declaration[] {
  const result: Declaration[] = []
  for (const part of style.split(';')) {
    const text = trim(part)
    if (text === '') continue
    const colon = text.indexOf(':')
    const name = colon < 0 ? '' : lower(trim(text.slice(0, colon)))
    const raw = colon < 0 ? '' : trim(text.slice(colon + 1))
    const mark = /[\t\n\f\r ]*![\t\n\f\r ]*important[\t\n\f\r ]*$/i.exec(raw)
    result.push({ name, value: lower(trim(mark === null ? raw : raw.slice(0, mark.index))),
      important: mark !== null, text })
  }
  return result
}

/** An absent result means C2-M-075 and C2-M-055 keep the existing behavior. */
export function mappedAlignment(
  style: string | undefined, align: string | undefined, classes: AlignmentClasses,
): { className: string, restStyle?: string, fromStyle: boolean } | undefined {
  const all = style === undefined ? [] : declarations(style)
  const alignments = all.filter(item => item.name === 'text-align')
  const effective = alignments.filter(item => item.important).at(-1) ?? alignments.at(-1)
  const value = effective?.value ?? (alignments.length === 0 && align !== undefined ? lower(align) : undefined)
  if (value !== 'left' && value !== 'center' && value !== 'right') return undefined
  const className = classes[value]
  if (className === undefined) return undefined
  const restStyle = alignments.length > 0 ? all.filter(item => item.name !== 'text-align').map(item => item.text).join('; ') : undefined
  return { className, ...(restStyle !== undefined ? { restStyle } : {}), fromStyle: alignments.length > 0 }
}
