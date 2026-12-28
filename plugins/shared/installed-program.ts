import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomicallySync } from './atomic-file.js'

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/**
 * Copies a program out of the installed package into the plugin's own folder and makes it runnable
 * there: a Mac unpacks a package's files without permission to run. A copy that isn't the expected
 * one is replaced. The executable extension stays, so Windows can start it.
 */
export async function installProgram(
  name: string,
  program: string,
  expected: string,
  bin: string,
): Promise<string> {
  const bytes = await fs.promises.readFile(program)
  const target = path.join(bin, `${name}-${expected.slice(0, 16)}${path.extname(program)}`)
  const present = fs.lstatSync(target, { throwIfNoEntry: false })
  if (present?.isFile() && sha256(await fs.promises.readFile(target)) === expected) {
    fs.chmodSync(target, 0o755)
    return target
  }
  writeAtomicallySync(target, bytes, 0o700)
  // Windows refuses to delete a program that is still running; an old copy goes at a later start.
  for (const old of fs.readdirSync(bin))
    if (old !== path.basename(target))
      try {
        fs.rmSync(path.join(bin, old), { force: true })
      } catch {
        /* Left for the next start. */
      }
  return target
}

/**
 * The whole environment of a plugin's own program. On Windows it also needs the system folder and
 * PATH the host gave the plugin (sockets cannot start without SystemRoot), and finds its temporary
 * folder in TEMP and TMP.
 */
export function programEnvironment(home: string, scratch: string): NodeJS.ProcessEnv {
  if (process.platform !== 'win32')
    return { HOME: home, TMPDIR: scratch, PATH: '/usr/bin:/bin', LC_ALL: 'C' }
  const system = ['SystemRoot', 'windir', 'SystemDrive', 'PATH'].flatMap((name) => {
    const value = process.env[name]
    return value ? [[name, value]] : []
  })
  return { ...Object.fromEntries(system), HOME: home, TEMP: scratch, TMP: scratch, LC_ALL: 'C' }
}
