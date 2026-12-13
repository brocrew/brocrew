import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Main's entry file as text, and the body that follows an anchor in it. */
export const INDEX = readFileSync(join(__dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8')

export function bodyAfter(anchor: string): string {
  const at = INDEX.indexOf(anchor)
  if (at < 0) throw new Error(`index.ts no longer says ${anchor}`)
  const open = INDEX.indexOf('{', at + anchor.length - 1)
  let depth = 0
  for (let index = open; index < INDEX.length; index += 1) {
    if (INDEX[index] === '{') depth += 1
    else if (INDEX[index] === '}') {
      depth -= 1
      if (depth === 0) return INDEX.slice(open + 1, index)
    }
  }
  throw new Error(`the body after ${anchor} never closes`)
}
