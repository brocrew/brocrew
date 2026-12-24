import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentHostLinkOver } from '../src/main/remote-server/link'
import { spawnSsh } from '../src/main/remote-server/ssh'
import { AgentKnowledgeAndSettings } from '../src/main/runtime/host-split/agent-knowledge-and-settings'

type Child = EventEmitter & { stdout: PassThrough }
const children: Child[] = []
vi.mock('node:child_process', () => ({
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    })
    children.push(child)
    return child
  },
}))

const MINUTE = 60_000
let host = ''
let servers = 0
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  host = `mill-${String(++servers)}.example`
})
afterEach(() => vi.useRealTimers())

const contact = () => {
  spawnSsh(host, 'fictional')
  const child = children.at(-1)!
  return {
    answers: () => child.stdout.emit('data', Buffer.from('hello')),
    ends: (code: number) => child.emit('exit', code),
  }
}

/** Whether an agent's list says that this server's connection cannot be reached. */
const saidUnreached = (): boolean => {
  const { notReached } = agentHostLinkOver('/fictional/server.mjs')
  const views = [
    { id: 'mill', name: 'Mill', provider: 'claude', host },
    { id: 'here', name: 'Here', provider: 'claude' },
  ]
  const deps = { door: { connections: { list: () => views }, serverNotReached: notReached } }
  const read = AgentKnowledgeAndSettings.prototype.connectionsForAgents
  const [mill, here] = read.call({ deps } as never)
  expect(here).not.toHaveProperty('cannotBeReached')
  return mill!.cannotBeReached === true
}

it('says nothing of a server nobody tried, or that is being tried', () => {
  expect(saidUnreached()).toBe(false)
  contact()
  expect(saidUnreached()).toBe(false)
})

it('says it once ssh fails, and no longer once the server answers', () => {
  contact().ends(255)
  expect(saidUnreached()).toBe(true)
  const next = contact()
  expect(saidUnreached()).toBe(true)
  next.answers()
  expect(saidUnreached()).toBe(false)
})

it('says it of a link that worked and was then lost', () => {
  const link = contact()
  link.answers()
  vi.advanceTimersByTime(MINUTE)
  link.ends(255)
  expect(saidUnreached()).toBe(true)
})

it('forgets a failure after five minutes in which nobody tried again', () => {
  contact().ends(255)
  vi.advanceTimersByTime(5 * MINUTE - 1)
  expect(saidUnreached()).toBe(true)
  vi.advanceTimersByTime(1)
  expect(saidUnreached()).toBe(false)
})

it('does not take a command that failed there for a server out of reach', () => {
  contact().ends(1)
  expect(saidUnreached()).toBe(false)
})

it('believes a newer answer over an old link that is given up only now', () => {
  const old = contact()
  old.answers()
  vi.advanceTimersByTime(MINUTE)
  contact().answers()
  old.ends(255)
  expect(saidUnreached()).toBe(false)
})
