/** A text as one line: every run of white space, line breaks included, becomes one space. */
export const oneLine = (text: string, limit = Infinity): string =>
  text.replace(/\s+/gu, ' ').trim().slice(0, limit)

/**
 * A field of a skill file's frontmatter as written: plain, quoted, or a folded or literal block, in
 * any order among other keys. `''` when the file has no such field.
 */
export function frontmatterValue(body: string, key: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body)?.[1] ?? ''
  const lines = header.split(/\r?\n/)
  const at = lines.findIndex((line) => line.startsWith(`${key}:`))
  if (at < 0) return ''
  const value = lines[at]!.slice(key.length + 1).trim()
  if (/^[|>][-+]?$/.test(value)) {
    const block: string[] = []
    for (const line of lines.slice(at + 1)) {
      if (line !== '' && !/^\s/.test(line)) break
      block.push(line.trim())
    }
    return block.join(value.startsWith('>') ? ' ' : '\n').trim()
  }
  if (value.startsWith('"')) {
    try {
      const text: unknown = JSON.parse(value)
      return typeof text === 'string' ? text : value
    } catch {
      return value
    }
  }
  if (value.startsWith("'")) return value.slice(1, -1).replace(/''/g, "'")
  return value.replace(/\s+#.*$/, '')
}
