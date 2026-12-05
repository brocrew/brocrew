import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function withoutProse(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

export function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const at = join(dir, entry)
    if (lstatSync(at).isDirectory()) walk(at, out)
    else if (/\.(ts|vue)$/.test(entry)) out.push(at)
  }
  return out
}

/**
 * The members of one object literal, sliced ⛔ **to the NEXT member rather than by a fixed width** —
 * a member's body runs until the next one begins, and a fixed slice reads the neighbour's code.
 */
export function membersOf(objectSource: string): Map<string, string> {
  const anchors = [...objectSource.matchAll(/^ {2}([A-Za-z_$][\w$]*)\s*:/gm)]
  const members = new Map<string, string>()
  anchors.forEach((anchor, index) => {
    const from = anchor.index ?? 0
    const to = anchors[index + 1]?.index ?? objectSource.length
    const name = anchor[1]
    if (name !== undefined) members.set(name, objectSource.slice(from, to))
  })
  return members
}
