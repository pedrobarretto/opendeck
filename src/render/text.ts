import { glyphWidths, type Weight } from './metrics.ts'

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

export const escapeXml = (text: string) => text.replace(/[&<>"']/g, (char) => entities[char] ?? char)

const known = glyphWidths[500]

const drawable = (char: string) => {
  if (known.has(char)) return char
  const base = [...char.normalize('NFKD')].filter((part) => known.has(part)).join('')
  // A letter we cannot draw leaves a visible mark. Emoji and other decoration just go.
  return base || (/[\p{L}\p{N}]/u.test(char) ? '?' : '')
}

/** No key can show more, and fitting takes longer the more there is to cut. */
const longest = 160

/** One line of text made only of glyphs the bundled font has. */
export const clean = (text: string | undefined) =>
  [...(text ?? '').slice(0, longest).normalize('NFC').replace(/\s+/g, ' ')].map(drawable).join('').replace(/ {2,}/g, ' ').trim()

/** Width in em. */
export const widthOf = (text: string, weight: Weight) =>
  [...text].reduce((sum, char) => sum + (glyphWidths[weight].get(char) ?? 600), 0) / 1000

export const truncate = (text: string, weight: Weight, em: number) => {
  if (widthOf(text, weight) <= em) return text
  const chars = [...text]
  while (chars.length > 0 && widthOf(`${chars.join('').trimEnd()}…`, weight) > em) chars.pop()
  // No dangling separator or space before the ellipsis.
  return `${chars.join('').replace(/[\s·,;:–-]+$/u, '')}…`
}

type Box = { width: number; max: number; min: number; weight: Weight }

/** Largest size that fits on one line; at the smallest size the text is cut. */
export const fitLine = (text: string, { width, max, min, weight }: Box) => {
  const size = Math.max(min, Math.min(max, Math.floor(width / Math.max(widthOf(text, weight), 0.01))))
  return { size, text: truncate(text, weight, width / size) }
}

/** Cuts words that are wider than a line, with a hyphen. */
const hyphenate = (text: string, weight: Weight, em: number) =>
  text.split(' ').flatMap((word) => {
    const parts = ['']
    for (const char of word) {
      const part = parts.at(-1) ?? ''
      if (part && widthOf(word, weight) > em && widthOf(`${part}${char}-`, weight) > em) {
        parts[parts.length - 1] = `${part}-`
        parts.push(char)
      } else parts[parts.length - 1] = part + char
    }
    return parts
  }).join(' ')

const breakLines = (text: string, weight: Weight, em: number, limit: number) => {
  const lines: string[] = []
  for (const word of text.split(' ')) {
    const last = lines.at(-1)
    const joined = last === undefined ? word : `${last} ${word}`
    if (last !== undefined && (widthOf(joined, weight) <= em || lines.length === limit)) lines[lines.length - 1] = joined
    else lines.push(word)
  }
  return lines
}

export const lineHeight = 1.14

/** Largest size at which the words fit in the box; at the smallest size lines are cut. */
export const fitBlock = (text: string, { width, height, max, min, weight }: Box & { height: number }) => {
  const at = (size: number, source = text) => {
    const limit = Math.max(1, Math.floor(height / (size * lineHeight)))
    return { size, lines: breakLines(source, weight, width / size, limit) }
  }
  const fits = ({ size, lines }: { size: number; lines: string[] }) => lines.every((row) => widthOf(row, weight) <= width / size)
  for (let size = max; size >= min; size--) {
    const block = at(size)
    if (fits(block)) return block
  }
  const { lines } = at(min, hyphenate(text, weight, width / min))
  return { size: min, lines: lines.map((row) => truncate(row, weight, width / min)) }
}
