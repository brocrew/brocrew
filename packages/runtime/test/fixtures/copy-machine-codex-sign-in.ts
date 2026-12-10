import { chmodSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** For probes and tests: a scratch Codex home signed in with a copy of a sign-in file. */
export async function copyMachineCodexSignIn(
  home: string,
  source = join(homedir(), '.codex', 'auth.json'),
): Promise<void> {
  const dest = join(home, 'auth.json')
  if (existsSync(dest)) return
  mkdirSync(home, { recursive: true })
  copyFileSync(source, dest)
  chmodSync(dest, 0o600)
}
