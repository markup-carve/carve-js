// The rule for `%%` behind an image opener, applied word for word (C2-I-024, C2-I-074): read the content with every
// `%%` as text, make the leftmost one that stands in no image a comment, and read again until each that is left stands
// in an image. It takes a whole read per comment, so it checks the scan on short inputs only.
import { AltImages } from '../../src/alt-images.ts'

interface Read {
  comments: Set<number>
  /** The `%%` that the passes of the read took as text, since each pass settles the notes for the next. */
  asked: Set<number>
  /** The images of the last pass. */
  images: { start: number, end: number }[]
}

const READS = new WeakMap<AltImages, Read>()

function readOf(images: AltImages): Read {
  let read = READS.get(images)
  if (read === undefined) READS.set(images, read = { comments: new Set(), asked: new Set(), images: [] })
  return read
}

function isText(this: AltImages, at: number): boolean {
  const { comments, asked } = readOf(this)
  if (comments.has(at)) return false
  asked.add(at)
  return true
}

const LITERAL: Partial<Record<keyof AltImages, unknown>> = {
  reset(this: AltImages) { READS.delete(this) },
  ahead(this: AltImages, into: AltImages) {
    READS.set(into, { comments: readOf(this).comments, asked: new Set(), images: [] })
    return into
  },
  startRead(this: AltImages) { readOf(this).asked = new Set() },
  startPass(this: AltImages) {
    readOf(this).images = []
  },
  keeps: isText,
  keepsInLabel: isText,
  caretInNote() {},
  keepInLabel() {},
  // A whole read per comment.
  startPart() { return false },
  enter() {},
  close() {},
  closed() {},
  form(this: AltImages, start: number, end: number) { readOf(this).images.push({ start, end }) },
  settles(this: AltImages) {
    const { comments, asked, images } = readOf(this)
    const outside = [...asked].filter((at) => !images.some(({ start, end }) => start < at && at < end))
    if (outside.length === 0) return false
    comments.add(Math.min(...outside))
    return true
  },
}

/** Runs `read` with the rule applied word for word in place of the scan's own bookkeeping. */
export function readLiterally<T>(read: () => T): T {
  const prototype = AltImages.prototype
  const own = Object.getOwnPropertyDescriptors(prototype)
  try {
    for (const [name, value] of Object.entries(LITERAL)) {
      Object.defineProperty(prototype, name, { value, configurable: true, writable: true })
    }
    Object.defineProperty(prototype, 'unsettled', { get: () => true, configurable: true })
    return read()
  } finally {
    Object.defineProperties(prototype, own)
  }
}
