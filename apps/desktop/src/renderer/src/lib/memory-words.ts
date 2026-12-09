import { pathTail } from '../../../shared/path-tail'

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
/** The files a provider keeps as the list of what else it holds. */
const INDEX_FILES = new Set(['MEMORY.md', 'memory_summary.md'])

function field(frontmatter: string, name: string): string {
  const value = new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(frontmatter)?.[1] ?? ''
  return value.trim().replace(/^(["'])(.*)\1$/, '$2')
}

/** How one memory file reads as a row: its title, one line about it, and its text. */
export function memoryWords(entry: { readonly path: string; readonly text: string }): {
  title: string
  line: string
  body: string
  index: boolean
} {
  const file = pathTail(entry.path)
  const frontmatter = FRONTMATTER.exec(entry.text)
  const body = entry.text.slice(frontmatter?.[0].length ?? 0).trim()
  if (INDEX_FILES.has(file))
    return { title: 'Index', line: 'The list a conversation starts with', body, index: true }
  const heading = /^#{1,3}[ \t]+(.+)$/m.exec(body)?.[1]?.trim() ?? ''
  const first =
    body
      .split('\n')
      .find((line) => line.trim() !== '' && !line.startsWith('#'))
      ?.trim() ?? ''
  const head = frontmatter?.[1] ?? ''
  return {
    title: field(head, 'name') || heading || file,
    line: field(head, 'description') || first,
    body,
    index: false,
  }
}
