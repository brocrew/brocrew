import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** A stand-in copy of a sign-in into a home: replaced when the home's differs from the source. */
export async function aSignInRecopy(
  source: string,
  home: string,
): Promise<'replaced' | 'unchanged'> {
  const dest = join(home, 'auth.json')
  const next = readFileSync(source)
  if (existsSync(dest) && readFileSync(dest).equals(next)) return 'unchanged'
  writeFileSync(`${dest}.next`, next)
  renameSync(`${dest}.next`, dest)
  return 'replaced'
}
