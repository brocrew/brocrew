import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { buildServerProgram } from '../../../scripts/build-server-program.mjs'
import { askServer } from '../src/main/remote-server/ask'
import { checkServer, serverProgramFrom } from '../src/main/remote-server/check'
import { serverFiles } from '../src/main/remote-server/files'
import { runSsh, type SshSeams } from '../src/main/remote-server/ssh'
import { pasted } from './remote-server-paste'

/**
 * The real thing against a Linux container with systemd and sshd (no AppArmor, no sign-in): the real
 * ssh, the Node download, systemd and Codex's install and sandbox. Not part of `pnpm run ci`.
 *
 *   BROCREW_SERVER_CONTAINER_CONFIG=<ssh config naming the host> BROCREW_SERVER_CONTAINER_HOST=<host>
 *
 * The account must have passwordless sudo (the admin line is pasted as the row gives it), and ssh must reach it
 * without a question.
 */
const config = process.env['BROCREW_SERVER_CONTAINER_CONFIG']
const host = process.env['BROCREW_SERVER_CONTAINER_HOST'] ?? 'server'
const ssh: SshSeams = { extraArgs: ['-F', config ?? ''] }
const target = { host, connection: 'smoke1', provider: 'codex' }
const SERVICE = 'brocrew-server-smoke1'

let work: string
const say = (what: string, value: unknown) =>
  console.log(`[container] ${what}: ${JSON.stringify(value)}`)
const onTheServer = async (command: string) => {
  const result = await runSsh(host, command, ssh)
  return { code: result.code, out: result.stdout.trim(), err: result.stderr.trim() }
}
/** A path spelled for the server's shell. */
const sh = (path: string) => `'${path.replaceAll("'", "'\\''")}'`
const mainPid = async () =>
  (await onTheServer(`systemctl --user show -p MainPID --value ${SERVICE}`)).out

beforeAll(async () => {
  if (config === undefined) return
  work = mkdtempSync(join(tmpdir(), 'rsc-'))
  // A clean start: no service, no program, no linger.
  await onTheServer(
    `systemctl --user disable --now ${SERVICE}; rm -rf "$HOME/.brocrew/c" "$HOME/.config/systemd/user/${SERVICE}.service"; sudo loginctl disable-linger "$USER"; true`,
  )
})
afterAll(() => work && rmSync(work, { recursive: true, force: true }))

it.skipIf(config === undefined)(
  'installs, starts and keeps the program on a real server, and replaces it only when idle',
  async () => {
    const out = join(work, 'server.mjs')
    await buildServerProgram({ out })
    const program = serverProgramFrom(readFileSync(out))
    say('program', { bytes: program.bytes.length, version: program.version })

    const first = await checkServer(target, program, { ssh, startWait: 30 })
    say('first check', first)
    expect(first.state).toBe('needs-admin')
    expect(first.command).toMatch(/^ssh -t \S+ 'sudo loginctl enable-linger \S+/)
    say('asks for the sandbox rule too', first.command?.includes('apparmor_parser') === true)
    expect(pasted(first.command!, config ?? '')).toBe(0)

    const second = await checkServer(target, program, { ssh })
    say('second check', second)
    expect(second.state).toBe('not-signed-in')
    const pid = await mainPid()
    expect(Number(pid)).toBeGreaterThan(0)

    // The same build is left alone.
    await checkServer(target, program, { ssh })
    expect(await mainPid()).toBe(pid)

    // A newer build replaces it, nothing running.
    const newer = serverProgramFrom(Buffer.concat([program.bytes, Buffer.from('\n// newer\n')]))
    const third = await checkServer(target, newer, { ssh })
    say('after the newer build', third)
    expect(third.state).toBe('not-signed-in')
    expect(await mainPid()).not.toBe(pid)
    expect((await askServer<{ version: string }>(host, 'smoke1', 'status', {}, ssh)).version).toBe(
      newer.version,
    )

    // Codex's own sign-in folder is the account's own, and it was never made.
    expect((await onTheServer('test ! -e "$HOME/.codex"')).code).toBe(0)
    say('arch', (await onTheServer('uname -m')).out)
  },
)

it.skipIf(config === undefined)(
  'copies files to and from the server with the real sftp, whole',
  async () => {
    const home = (await onTheServer('echo "$HOME"')).out
    const files = serverFiles({ host, connection: 'smoke1', cwd: home }, { ssh })
    const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

    // A few megabytes of anything, under a name that needs quoting.
    const bytes = randomBytes(4 * 1024 * 1024)
    const local = join(work, 'my "odd" file.bin')
    writeFileSync(local, bytes)
    const there = await files.put(local)
    say('put', there)
    expect(there.startsWith(`${home}/.brocrew/c/smoke1/files/`)).toBe(true)
    const listed = await onTheServer(`sha256sum ${sh(there)}`)
    expect(listed.out.split(' ')[0]).toBe(sha(bytes))

    // And back: a whole ordinary file, gone when let go.
    const copy = await files.bring(there)
    expect(sha(readFileSync(copy.path))).toBe(sha(bytes))
    copy.release()

    // A path relative to the conversation's folder, and one that is not there.
    expect((await onTheServer(`cp ${sh(there)} "$HOME/relative.bin"`)).code).toBe(0)
    const relative = await files.bring('relative.bin')
    expect(sha(readFileSync(relative.path))).toBe(sha(bytes))
    relative.release()
    await expect(files.bring(`${home}/no-such-file.md`)).rejects.toThrow(
      /Could not copy .*no-such-file\.md from the server: .*/,
    )

    // Names that look like patterns are the files they say, even beside files they would match.
    for (const [odd, sibling] of [
      ['report[1].md', 'report1.md'],
      ['a*b.md', 'aXb.md'],
    ] as const) {
      writeFileSync(join(work, sibling), 'the sibling')
      const oddLocal = join(work, odd)
      writeFileSync(oddLocal, 'the one asked for')
      const oddThere = await files.put(oddLocal)
      expect((await onTheServer(`cat ${sh(oddThere)}`)).out).toBe('the one asked for')
      const sibThere = await files.put(join(work, sibling))
      expect((await onTheServer(`cp ${sh(sibThere)} ${sh(`${home}/${sibling}`)}`)).code).toBe(0)
      expect((await onTheServer(`cp ${sh(oddThere)} ${sh(`${home}/${odd}`)}`)).code).toBe(0)
      const back = await files.bring(`${home}/${odd}`)
      expect(readFileSync(back.path, 'utf8')).toBe('the one asked for')
      back.release()
      await onTheServer(`rm -f ${sh(`${home}/${sibling}`)} ${sh(`${home}/${odd}`)}`)
    }

    // A tool call from the server: its named file arrives for the call, a read_document path is real.
    let seen = ''
    await files.aroundToolCall('reply_to_parent', { resources: [there] }, async (args) => {
      seen = readFileSync((args['resources'] as string[])[0]!).length.toString()
      return { text: 'ok' }
    })
    expect(seen).toBe(String(bytes.length))
    await onTheServer('rm -f "$HOME/relative.bin"')
  },
)
