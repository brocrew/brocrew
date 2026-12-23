import { execFileSync } from 'node:child_process'

/** Every path this user's programs have open, their working folders included; null: unreadable. */
export function openPaths(): readonly string[] | null {
  let listed: string
  try {
    listed = execFileSync(
      process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof',
      ['-nPlw', '-u', String(process.getuid!()), '-F', 'n'],
      {
        encoding: 'utf8',
        // Without a UTF-8 locale it writes other letters as codes.
        env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
        maxBuffer: 512 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 60_000,
      },
    )
  } catch (error) {
    // It answers 1 when some process went away; the list is whole then.
    const { status, stdout } = error as { status?: number | null; stdout?: string }
    if (status !== 1 || !stdout) return null
    listed = stdout
  }
  const paths = listed.split('\n').flatMap((line) => (line.startsWith('n/') ? [line.slice(1)] : []))
  // This process always has files open, so an empty list is a list that could not be read.
  return paths.length === 0 ? null : paths.map((path) => path.normalize())
}
