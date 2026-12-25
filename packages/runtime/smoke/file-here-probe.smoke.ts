import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'vitest'
import type { RuntimeEvent } from '../src/events'
import { announcedVersion, closeBounded, loopbackRuntime, startLoopback, type SeenRequest } from './loopback-claude'

/** "Allow for this conversation" on a command and on a file: does it still hold after a restart? */
const say = (...words: unknown[]) => console.log('TRY', ...words)
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const CALLS: Record<string, { name: string; input: Record<string, unknown> }> = {
  outsideBefore: { name: 'Write', input: { file_path: 'ROOTother/a.txt', content: 'a' } },
  fileOne: { name: 'Write', input: { file_path: 'CWD/one.txt', content: 'a' } },
  fileTwo: { name: 'Write', input: { file_path: 'CWD/sub/two.txt', content: 'a' } },
  deleteIt: { name: 'Bash', input: { command: 'rm one.txt', description: 'a step' } },
  moveIt: { name: 'Bash', input: { command: 'mv sub/two.txt sub/moved.txt', description: 'a step' } },
  otherCommand: { name: 'Bash', input: { command: 'npm run made-up-script', description: 'a step' } },
  workFolder: { name: 'Write', input: { file_path: 'ROOTwork/a.txt', content: 'a' } },
  outside: { name: 'Write', input: { file_path: 'ROOTother/b.txt', content: 'a' } },
  gitFile: { name: 'Write', input: { file_path: 'CWD/.git/hooks/made-up', content: 'a' } },
}

it('allows for this conversation', { timeout: 400_000 }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'allow-here-'))
  let n = 0
  let served = 0
  const service = await startLoopback((request: SeenRequest) => {
    const messages = (request.body as { messages?: { role: string; content: unknown }[] }).messages ?? []
    const offered = ((request.body as { tools?: unknown[] }).tools ?? []).length > 0
    // Claude Code puts steps in a row into one message, so each step is answered once, by count.
    const steps = [...JSON.stringify(messages).matchAll(/STEP (\w+)/g)].map((one) => one[1]!)
    const key = steps.at(-1)
    const isNew = offered && steps.length > served
    if (isNew) served = steps.length
    return !isNew || !key
      ? { kind: 'text', text: 'done' }
      : { kind: 'tool_use', name: CALLS[key]!.name, input: JSON.parse(JSON.stringify(CALLS[key]!.input).replace('CWD', rig.cwd).replace('ROOT', `${roots}/`)), id: `toolu_${String(++n)}` }
  })
  const rig = await loopbackRuntime({ scratch, label: 'all', port: service.port })
  const roots = mkdtempSync(join(tmpdir(), 'allow-roots-'))
  for (const one of ['work', 'other']) mkdirSync(join(roots, one))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { cwd: rig.cwd })
  git('init', '-q')
  mkdirSync(join(rig.cwd, '.claude'), { recursive: true })
  writeFileSync(join(rig.cwd, '.claude', 'settings.json'), JSON.stringify({ permissions: { ask: ['Bash(git push *)'], deny: ['Bash(curl *)'] } }))
  const open = async (resume?: unknown) => {
    const options = { cwd: rig.cwd, providerHome: rig.providerHome, approvalMode: 'ask' } as never
    const handle = resume ? await rig.runtime.resume(resume as never, options) : await rig.runtime.start(options)
    const events: RuntimeEvent[] = []
    void (async () => {
      for await (const event of handle.events()) events.push(event)
    })()
    const step = async (key: string, answer: 'allow' | 'allow_for_session' | 'deny') => {
      const from = events.length
      await handle.send(`STEP ${key}`)
      const asked: string[] = []
      for (const until = Date.now() + 30_000; Date.now() < until; await sleep(100)) {
        const fresh = events.slice(from)
        const cards = fresh.filter((one) => one.type === 'permission_request')
        if (cards.length > asked.length) {
          const card = cards[asked.length] as Extract<RuntimeEvent, { type: 'permission_request' }>
          asked.push(card.scope.availableDecisions.join(' '))
          await handle.respondPermission(card.id, { outcome: answer })
        }
        if (fresh.some((one) => one.type === 'turn' && ['completed', 'failed', 'interrupted'].includes(one.state))) break
      }
      const result = events.slice(from).find((one) => one.type === 'tool_result') as { ok?: boolean; summary?: string } | undefined
      say(key.padEnd(13), asked.length === 0 ? 'did not ask' : `ASKED (${asked.join(' / ')})`, '| ran ok:', result?.ok, '|', (result?.summary ?? '').slice(0, 90).replace(/\s+/g, ' '))
    }
    return { handle, step }
  }
  const one = await open()
  one.handle.setWorkFolders([join(roots, 'work')])
  await one.step('outsideBefore', 'deny')
  say('Claude Code', announcedVersion(rig.recorded.frames))
  await one.step('fileOne', 'allow_for_session')
  for (const key of ['fileTwo', 'deleteIt', 'moveIt', 'otherCommand', 'workFolder', 'outside', 'gitFile']) await one.step(key, 'deny')
  await closeBounded(one.handle, 10_000)
  await service.close()
  rmSync(scratch, { recursive: true, force: true })
})
