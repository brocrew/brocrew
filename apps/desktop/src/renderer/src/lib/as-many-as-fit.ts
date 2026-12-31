import { ON_SCREEN_CHARS } from '../../../shared/text-budgets'

const MORE = 'More stands there than fits here.'
/** Whole lines only, as many as may be told. */
export function asManyAsFit(lines: readonly string[]): string {
  const all = lines.join('\n')
  if (all.length <= ON_SCREEN_CHARS) return all
  let told = ''
  for (const line of lines) {
    if (told.length + line.length + MORE.length + 2 > ON_SCREEN_CHARS) break
    told += `${line}\n`
  }
  return `${told}${MORE}`
}
