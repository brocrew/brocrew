import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { z } from 'zod'
import { createRemoteRuntime } from '@brobot2/runtime/remote'
import type { RuntimeEvent, SessionHandle, StartOptions } from '@brobot2/runtime'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { nodeFolder, agentHostFolder } from '@brobot2/shared/remote-server'
import { buildAgentHost } from '../../../scripts/build-agent-host.mjs'
import { checkAgentHost, agentHostFrom } from '../src/main/remote-server/check'
import { agentHostBridge } from '../src/main/remote-server/session-link'
import { handedOnTheServer, serverFiles } from '../src/main/remote-server/files'
import { runSsh, spawnSsh, type SshSeams } from '../src/main/remote-server/ssh'
import { NODE_VERSION } from '../src/main/remote-server/install'
import { pasted } from './remote-server-paste'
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
const controlled = new Set<RemoteLink>()
const service = 'brocrew-server-turn1'
const onServer = (command: string) => runSsh(target.host, command, ssh)

beforeAll(async () => {
  if (!config) return
  work = mkdtempSync(join(tmpdir(), 'rst-'))
  await onServer(`systemctl --user disable --now ${service} 2>/dev/null; true`)
})
afterAll(async () => {
  link?.close()
  for (const held of controlled) held.close()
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

// Keep the real SSH child's process handle so a test can kill or suspend only that transport.
function controlledBridge() {
  const command = `"${nodeFolder('$HOME', NODE_VERSION)}/bin/node" "${agentHostFolder('$HOME', target.connection)}/server.mjs" bridge`
  const child = spawnSsh(target.host, command, ssh)
  let loseNextSend = false
  const outgoing = new Transform({
    transform(chunk, _encoding, done) {
      if (loseNextSend) {
        const request = JSON.parse(String(chunk)) as { op?: string; args?: { method?: string } }
        if (request.op === 'turn.call' && request.args?.method === 'send') {
          loseNextSend = false
          child.kill('SIGKILL')
          return done()
        }
      }
      done(null, chunk)
    },
  })
  outgoing.pipe(child.stdin!)
  const bridge = new RemoteLink(child.stdout!, outgoing)
  child.stdin!.once('error', (error) => bridge.close(error))
  child.once('close', () => bridge.close())
  child.once('error', (error) => bridge.close(error))
  controlled.add(bridge)
  child.stderr!.resume()
  bridge.onClose(() => {
    controlled.delete(bridge)
    child.kill('SIGKILL')
  })
  return {
    child,
    bridge,
    runtime: createRemoteRuntime('codex', bridge),
    loseNextSend: () => {
      loseNextSend = true
    },
  }
}

async function unacceptedSend(options: StartOptions) {
  const first = controlledBridge()
  const session = await first.runtime.start(options)
  await aTurn(session, 'previous answer', 'allow')
  first.loseNextSend()
  let accepted = false
  await expect(
    session.send('never delivered', undefined, () => {
      accepted = true
    }),
  ).rejects.toThrow()
  await first.bridge.closed
  expect(accepted).toBe(false)
  const next = controlledBridge()
  try {
    expect(await next.runtime.checkStatus(session.serverSessionKey)).toMatchObject({
      status: 'finished',
      answer: { text: 'echo: previous answer' },
      ending: { state: 'completed' },
    })
  } finally {
    next.bridge.close()
  }
}

async function disposeOneReconnect(options: StartOptions) {
  const first = controlledBridge()
  const one = await first.runtime.start(options)
  const two = await first.runtime.start(options)
  await one.send('hold')
  await two.send('hold')
  first.child.kill('SIGKILL')
  await first.bridge.closed
  const next = controlledBridge()
  try {
    const second = await next.runtime.reconnect(
      two.serverSessionKey,
      options.agentTools,
      options.cwd!,
    )
    const cancelled = await next.runtime.reconnect(
      one.serverSessionKey,
      options.agentTools,
      options.cwd!,
    )
    // The host's cancelled-check branch uses this local disposal; its race is tested separately.
    cancelled.session!.dispose()
    await second.session!.interrupt()
    expect(await next.runtime.checkStatus(two.serverSessionKey)).toMatchObject({
      status: 'finished',
      ending: { state: 'interrupted' },
    })
    expect(await next.runtime.checkStatus(one.serverSessionKey)).toEqual({ status: 'working' })
    const remaining = await next.runtime.reconnect(
      one.serverSessionKey,
      options.agentTools,
      options.cwd!,
    )
    await remaining.session!.interrupt()
    await remaining.session!.close()
    await second.session!.close()
  } finally {
    next.bridge.close()
  }
}

async function unseenApprovalOnSameLink(options: StartOptions) {
  const first = controlledBridge()
  const session = await first.runtime.start({ ...options, approvalMode: 'ask' })
  session.dispose()
  let frames = ''
  first.child.stdout!.on('data', (chunk) => {
    frames += String(chunk)
  })
  try {
    // Start the scripted turn with no client event registration to receive its card.
    await first.bridge.ask('turn.call', {
      key: session.serverSessionKey,
      method: 'send',
      args: ['an unseen approval'],
    })
    await expect.poll(() => frames).toContain('"type":"permission_request"')
    await first.runtime.reconnect(session.serverSessionKey, options.agentTools, options.cwd!)
    await expect
      .poll(() => first.runtime.checkStatus(session.serverSessionKey), { timeout: 10_000 })
      .toMatchObject({ status: 'finished', ending: { state: 'interrupted' } })
  } finally {
    first.bridge.close()
  }
}

async function killedLink(options: StartOptions) {
  const first = controlledBridge()
  const session = await first.runtime.start(options)
  await session.send('hold-stop')
  const key = session.serverSessionKey
  first.child.kill('SIGKILL')
  await first.bridge.closed
  const next = controlledBridge()
  try {
    expect(await next.runtime.checkStatus(key)).toEqual({ status: 'working' })
    const attached = await next.runtime.reconnect(key, options.agentTools, options.cwd!)
    expect(attached.status).toBe('working')
    expect(attached.session!.ref).toEqual(session.ref)
    const stopped = attached.session!.interrupt()
    await delay(100)
    expect(attached.session!.status()).toBe('working')
    await stopped
    expect(attached.session!.status()).toBe('idle')
    expect(await next.runtime.checkStatus(key)).toMatchObject({
      status: 'finished',
      ending: { state: 'interrupted' },
    })
    await attached.session!.close()
  } finally {
    next.bridge.close()
  }
}

async function approvalAfterDrop(options: StartOptions) {
  const first = controlledBridge()
  const session = await first.runtime.start({ ...options, approvalMode: 'ask' })
  await session.send('a pending approval')
  let id: string | undefined
  for await (const event of session.events()) {
    if (event.type === 'permission_request') {
      id = event.id
      break
    }
  }
  expect(id).toBeDefined()
  // Leaving a for-await loop disposes its iterator; use the remote key for the new stream.
  first.child.kill('SIGKILL')
  await first.bridge.closed
  const next = controlledBridge()
  try {
    const attached = await next.runtime.reconnect(
      session.serverSessionKey,
      options.agentTools,
      options.cwd!,
    )
    expect(attached.session).toMatchObject({ ref: session.ref })
    await expect
      .poll(() => next.runtime.checkStatus(session.serverSessionKey), { timeout: 10_000 })
      .toMatchObject({ status: 'finished', ending: { state: 'interrupted' } })
    await expect(
      next.bridge.ask('turn.call', {
        key: session.serverSessionKey,
        method: 'respondPermission',
        args: [id, { outcome: 'allow' }],
      }),
    ).rejects.toThrow()
  } finally {
    next.bridge.close()
  }
}

async function quitAndReopen(options: StartOptions) {
  const first = controlledBridge()
  const working = await first.runtime.start(options)
  await working.send('hold')
  const workingKey = working.serverSessionKey
  await working.close('app-quit')
  const reopened = controlledBridge()
  try {
    expect(await reopened.runtime.checkStatus(workingKey)).toEqual({ status: 'working' })
    const attached = await reopened.runtime.reconnect(workingKey, options.agentTools, options.cwd!)
    await attached.session!.interrupt()
    await attached.session!.close()

    const finishing = await reopened.runtime.start(options)
    await finishing.send('result after quit')
    const key = finishing.serverSessionKey
    await finishing.close('app-quit')
    const later = controlledBridge()
    try {
      await expect
        .poll(() => later.runtime.checkStatus(key), { timeout: 10_000 })
        .toMatchObject({
          status: 'finished',
          answer: { text: 'echo: result after quit' },
          ending: { state: 'completed' },
        })
      // The answer is read without another start, resume or send.
      expect(await later.runtime.checkStatus(key)).toMatchObject({
        answer: { text: 'echo: result after quit' },
      })
      expect((await onServer(`systemctl --user restart ${service}`)).code).toBe(0)
      await later.bridge.closed
      await expect
        .poll(
          async () => {
            const restarted = controlledBridge()
            try {
              return await restarted.runtime.checkStatus(key)
            } finally {
              restarted.bridge.close()
            }
          },
          { timeout: 10_000 },
        )
        .toEqual({ status: 'gone' })
    } finally {
      later.bridge.close()
    }
  } finally {
    reopened.bridge.close()
  }
}

/**
 * A Mac that sleeps in the middle of a BroCrew call: the server waits for the answer, as it does for
 * any BroCrew call on either host, and the call is answered once the Mac wakes.
 */
async function suspendedTransport(options: StartOptions) {
  // Windows has no way to freeze a process the way a sleeping Mac freezes its ssh.
  if (process.platform === 'win32') return
  const first = controlledBridge()
  let called = false
  let accepted!: () => void
  const inputAccepted = new Promise<void>((resolve) => (accepted = resolve))
  const session = await first.runtime.start({
    ...options,
    agentTools: {
      server: 'brobot',
      tools: [
        {
          name: 'read',
          description: 'A callback while the client cannot answer.',
          input: { from: z.string() },
          call: async () => {
            called = true
            return { text: 'The callback answered.' }
          },
        },
      ],
    },
  })
  const pending = session.send('brocrew-sleep', undefined, accepted)
  await inputAccepted
  expect(first.child.kill('SIGSTOP')).toBe(true)
  const observer = controlledBridge()
  try {
    // Past the two minutes a server once allowed a BroCrew call.
    await delay(125_000)
    expect(await observer.runtime.checkStatus(session.serverSessionKey)).toEqual({
      status: 'working',
    })
    expect(called).toBe(false)
    expect(first.child.kill('SIGCONT')).toBe(true)
    await pending
    await expect
      .poll(() => observer.runtime.checkStatus(session.serverSessionKey), { timeout: 60_000 })
      .toMatchObject({
        status: 'finished',
        answer: { text: expect.stringContaining('The callback answered.') },
      })
    expect(called).toBe(true)
    console.log('RESULT remote-lifetime callback answered after a 125 s freeze')
  } finally {
    first.bridge.close()
    observer.bridge.close()
  }
}

it.skipIf(config === undefined)(
  'starts, streams, approves, denies, stops, resumes and calls BroCrew over real SSH',
  async () => {
    const out = join(work, 'server.mjs')
    await buildAgentHost({
      entry: join(import.meta.dirname, '../test/lib/remote-turn-entry.ts'),
      out,
    })
    const program = agentHostFrom(readFileSync(out))
    const first = await checkAgentHost(target, program, { ssh, startWait: 30 })
    if (first.state === 'needs-admin') expect(pasted(first.command!, config ?? '')).toBe(0)
    expect((await checkAgentHost(target, program, { ssh })).state).toBe('ready')
    const home = (await onServer('printf %s "$HOME"')).stdout
    const cwd = `${home}/turn-work`
    expect((await onServer('mkdir -p "$HOME/turn-work"')).code).toBe(0)
    link = agentHostBridge(target, ssh)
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
    const copies = await handed.copy([{ path: localFile, kind: 'file' }])
    const serverFile = copies[0]!.path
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
            call: async (args: Record<string, unknown>) => {
              expect(args).toEqual({ from: 'server' })
              return { text: 'BroCrew answered on the Mac' }
            },
          },
          {
            name: 'reply_to_parent',
            description: 'Hand back the report.',
            input: { resources: z.array(z.string()) },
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
    const newer = agentHostFrom(Buffer.concat([program.bytes, Buffer.from('\n// next build\n')]))
    // The older program stays for the turn, and says how the server is meanwhile.
    expect(await checkAgentHost(target, newer, { ssh })).toMatchObject({ state: 'ready' })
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
    const unattended = { ...options, approvalMode: 'auto' as const }
    await unacceptedSend(unattended)
    await disposeOneReconnect(unattended)
    await unseenApprovalOnSameLink(unattended)
    await killedLink(unattended)
    await approvalAfterDrop(unattended)
    await suspendedTransport(unattended)
    await quitAndReopen(unattended)
    expect((await onServer('test ! -e "$HOME/.codex"')).code).toBe(0)
    console.log(
      `RESULT remote-turn ${process.arch}: two-starts stream approve deny stop resume BroCrew-tools sftp-tool-files busy-replacement PASS; stand-in model; no real sign-in`,
    )
    console.log(
      `RESULT remote-lifetime ${process.arch}: unaccepted-send shared-link-disposal same-link-unseen-approval killed-link check-status reconnect interrupted-approval confirmed-stop app-quit reopen retained-result service-restart-gone frozen-client-call-waits PASS; FakeRuntime; physical Mac sleep unproven`,
    )
  },
  240_000,
)
