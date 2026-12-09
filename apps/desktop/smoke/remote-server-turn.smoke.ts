import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { z } from 'zod'
import { createRemoteRuntime } from '@brobot2/runtime/remote'
import type { RuntimeEvent, SessionHandle, StartOptions } from '@brobot2/runtime'
import type { RemoteLink } from '@brobot2/shared/remote-link'
import { buildServerProgram } from '../../../scripts/build-server-program.mjs'
import { checkServer, serverProgramFrom } from '../src/main/remote-server/check'
import { serverBridge } from '../src/main/remote-server/session-link'
import { handedOnTheServer, serverFiles } from '../src/main/remote-server/files'
import { runSsh, type SshSeams } from '../src/main/remote-server/ssh'
import { skillsAsSent, type WirePrepareAnswer } from '../src/main/prepare-agent'
import { readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'

// Run only on throwaway Linux runners with the same SSH/systemd setup as the install smoke.
const config = process.env['BROCREW_SERVER_CONTAINER_CONFIG']
const target = {
  host: process.env['BROCREW_SERVER_CONTAINER_HOST'] ?? 'server',
  connection: 'turn1',
  provider: 'codex',
}
const ssh: SshSeams = { extraArgs: ['-F', config ?? ''] }
let work: string
let link: RemoteLink | undefined
const service = 'brocrew-server-turn1'
const onServer = (command: string) => runSsh(target.host, command, ssh)

beforeAll(async () => {
  if (!config) return
  work = mkdtempSync(join(tmpdir(), 'rst-'))
  await onServer(`systemctl --user disable --now ${service} 2>/dev/null; true`)
})
afterAll(async () => {
  link?.close()
  if (!config) return
  // The hosted script checks logout survival; the throwaway runner owns this service's lifetime.
  rmSync(work, { recursive: true, force: true })
})

async function aTurn(session: SessionHandle, text: string, decision: 'allow' | 'deny') {
  const events: RuntimeEvent[] = []
  const iterator = session.events()[Symbol.asyncIterator]()
  const done = (async () => {
    while (true) {
      const next = await iterator.next()
      if (next.done) throw new Error('The turn stream ended early.')
      events.push(next.value)
      if (next.value.type === 'permission_request')
        await session.respondPermission(next.value.id, { outcome: decision })
      if (next.value.type === 'turn') return
    }
  })()
  await session.send(text)
  await done
  return events
}

it.skipIf(config === undefined)(
  'starts, streams, approves, denies, stops, resumes and calls BroCrew over real SSH',
  async () => {
    const out = join(work, 'server.mjs')
    await buildServerProgram({
      entry: join(import.meta.dirname, '../test/lib/remote-turn-entry.ts'),
      out,
    })
    const program = serverProgramFrom(readFileSync(out))
    const first = await checkServer(target, program, { ssh, startWait: 30 })
    if (first.state === 'needs-admin') expect((await onServer(first.command!)).code).toBe(0)
    expect((await checkServer(target, program, { ssh })).state).toBe('ready')
    const home = (await onServer('printf %s "$HOME"')).stdout
    const cwd = `${home}/turn-work`
    expect((await onServer('mkdir -p "$HOME/turn-work"')).code).toBe(0)
    link = serverBridge(target, ssh)
    const prepare = {
      provider: 'codex',
      profileId: 'robin',
      cwd,
      context: { profileSlug: 'robin', cwd, startedBy: null, root: 'not-yet-numbered' },
      skills: skillsAsSent(
        readBuiltInSkills(join(import.meta.dirname, '../resources/built-in-skills')),
      ),
    }
    expect(await link.ask('prepare', { ...prepare, cwd: `${home}/missing-folder` })).toEqual({
      refused: 'That folder isn’t on the server. Pick another.',
    })
    expect(await link.ask('prepare', { ...prepare, cwd: '' })).toMatchObject({
      cwd: `${home}/.brocrew/c/turn1/profiles/robin/codex`,
    })
    expect(await link.ask('prepare', { ...prepare, cwd: '~' })).toMatchObject({ cwd: home })
    const prepared = await link.ask<WirePrepareAnswer>('prepare', prepare)
    if ('refused' in prepared) throw new Error(prepared.refused)
    expect(prepared.cwd).toBe(cwd)
    expect(prepared.providerHome).toBe(`${home}/.brocrew/c/turn1/profiles/robin/codex`)
    expect(JSON.stringify(prepared)).not.toContain('/Users/')
    const files = serverFiles({ ...target, cwd }, { ssh })
    const handed = handedOnTheServer(files)
    const localFile = join(work, 'report.txt')
    writeFileSync(localFile, 'The server copy is complete.')
    await handed.copy([{ path: localFile, kind: 'file' }])
    const serverFile = handed.pathOf(localFile)
    expect(serverFile.startsWith(`${home}/.brocrew/c/turn1/files/`)).toBe(true)
    let startFacts: unknown
    const runtime = createRemoteRuntime('codex', link, {
      toolCalls: () => (name, args, run) =>
        files.aroundToolCall(name, args, run as Parameters<typeof files.aroundToolCall>[2]),
      onStarted: (facts) => {
        startFacts = facts
      },
    })
    expect(
      (await runtime.listModels({ providerHome: prepared.providerHome })).length,
    ).toBeGreaterThan(0)
    const options: StartOptions = {
      cwd,
      providerHome: prepared.providerHome,
      approvalMode: 'ask' as const,
      agentTools: {
        server: 'brobot',
        tools: [
          {
            name: 'read',
            description: 'Read the work.',
            input: { from: z.string() },
            beyondItsRails: 'nothing-its-rails-do-not-cover' as const,
            call: async (args: Record<string, unknown>) => {
              expect(args).toEqual({ from: 'server' })
              return { text: 'BroCrew answered on the Mac' }
            },
          },
          {
            name: 'reply_to_parent',
            description: 'Hand back the report.',
            input: { resources: z.array(z.string()) },
            beyondItsRails: 'nothing-its-rails-do-not-cover' as const,
            call: async (args: Record<string, unknown>) => {
              const brought = (args['resources'] as string[])[0]!
              expect(brought).not.toBe(serverFile)
              expect(readFileSync(brought, 'utf8')).toBe('The server copy is complete.')
              return { text: 'BroCrew received the server file' }
            },
          },
        ],
      },
    }
    const session = await runtime.start(options)
    expect(startFacts).toMatchObject({
      config: { home: prepared.providerHome },
      memoryNotes: { names: [] },
    })
    const allowed = await aTurn(session, 'hello server', 'allow')
    expect(allowed.some((event) => event.type === 'assistant_delta')).toBe(true)
    expect(allowed.find((event) => event.type === 'tool_result')).toMatchObject({ ok: true })
    const denied = await aTurn(session, 'no command', 'deny')
    expect(denied.find((event) => event.type === 'tool_result')).toMatchObject({ ok: false })
    const tool = await aTurn(session, 'brocrew-tool', 'allow')
    expect(tool.find((event) => event.type === 'assistant_message')).toMatchObject({
      text: 'echo: BroCrew answered on the Mac',
    })
    const fileTool = await aTurn(session, `brocrew-file:${serverFile}`, 'allow')
    expect(fileTool.find((event) => event.type === 'assistant_message')).toMatchObject({
      text: 'echo: BroCrew received the server file',
    })
    await session.send('hold')
    const newer = serverProgramFrom(
      Buffer.concat([program.bytes, Buffer.from('\n// next build\n')]),
    )
    expect(await checkServer(target, newer, { ssh })).toMatchObject({
      state: 'cannot-connect',
      reason: expect.stringContaining('still running a turn'),
    })
    await session.interrupt()
    expect(session.status()).toBe('idle')
    const ref = session.ref!
    await session.close()
    const resumed = await runtime.resume(ref, options)
    expect(resumed.ref).toEqual(ref)
    expect(
      (await aTurn(resumed, 'resumed answer', 'allow')).some((event) => event.type === 'turn'),
    ).toBe(true)
    await resumed.close()
    const second = await runtime.start(options)
    expect(
      (await aTurn(second, 'second start on the same bridge', 'allow')).some(
        (event) => event.type === 'assistant_delta',
      ),
    ).toBe(true)
    await second.close()
    expect((await onServer('test ! -e "$HOME/.codex"')).code).toBe(0)
    console.log(
      `RESULT remote-turn ${process.arch}: two-starts stream approve deny stop resume BroCrew-tools sftp-tool-files busy-replacement PASS; stand-in model; no real sign-in`,
    )
  },
  120_000,
)
