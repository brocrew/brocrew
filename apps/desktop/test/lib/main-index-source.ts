import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Main's entry file as text, and the body that follows an anchor in it. */
export const INDEX = readFileSync(join(__dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8')

export function bodyAfter(anchor: string, source = INDEX): string {
  const at = source.indexOf(anchor)
  if (at < 0) throw new Error(`The source no longer says ${anchor}`)
  const open = source.indexOf('{', at + anchor.length - 1)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, index)
    }
  }
  throw new Error(`the body after ${anchor} never closes`)
}
