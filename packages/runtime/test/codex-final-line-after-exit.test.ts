import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SpawnCodexTransport, type CodexIncoming } from '../src/codex/codex-transport'

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}))

it('delivers a complete turn ending still in stdout when the child exits', async () => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  })
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  const transport = new SpawnCodexTransport('fixture', [], { env: {} })
  onTestFinished(() => transport.close())

  const seen: CodexIncoming[] = []
  const reading = (async () => {
    for await (const value of transport.incoming()) seen.push(value)
  })()
  const started = { method: 'turn/started', params: { turn: { id: 'fixture-turn' } } }
  const completed = {
    method: 'turn/completed',
    params: { turn: { id: 'fixture-turn', status: 'completed' } },
  }
  const ending = JSON.stringify(completed) + '\n'

  child.stdout.write(JSON.stringify(started) + '\n')
  child.stdout.write(ending.slice(0, 12))
  // Node can report process exit before the stdout pipe has drained.
  child.emit('exit', 0, null)
  child.stdout.write(ending.slice(12))
  child.stdout.end()
  child.stderr.end()
  child.emit('close', 0, null)
  await reading

  expect(seen).toEqual([
    { kind: 'notification', ...started },
    { kind: 'notification', ...completed },
  ])
})
