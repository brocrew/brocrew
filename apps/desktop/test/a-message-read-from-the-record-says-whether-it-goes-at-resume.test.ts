import type { SessionHandle } from '@brobot2/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { pauseKeptIn } from '../src/main/update-settings'
import { aServiceWorld } from './helpers/a-service-world'
import {
  aTurnRunsIn,
  installCutFixture,
  ledger,
  now,
  SOON,
  starts,
  window as itsWindow,
} from './helpers/a-cut-turn-fixture'
import { THE_APP_ITSELF, type RuntimeHost } from './helpers/test-host'
import { RecordingSink } from './lib/host-fixture'

const WAITED = 'Water the beds'
const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

type World = ReturnType<typeof aServiceWorld>
const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.cleanUp()
})

/** The app with a gardener whose turn runs until `letGo`. */
async function atWork() {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('gardener', 'normal')
  const pause = pauseKeptIn(world.folder)
  const host = world.aHost({ pause })
  let end!: () => void
  world.turnsWait = new Promise((resolve) => (end = resolve))
  const { sessionId: id } = await host.createSession(
    { provider: 'claude', profileId: 'gardener', cwd: world.folder, approvalMode: 'auto' },
    world.window,
  )
  await host.send(id, 'Look at the garden', world.window)
  await expect.poll(() => world.store.theOpenTurn(id)).not.toBeNull()
  const letGo = async () => {
    end()
    world.turnsWait = null
    await expect.poll(() => world.store.theOpenTurn(id)).toBeNull()
  }
  const closedAndOpened = async () => {
    const closing = host.closeAll()
    end()
    await closing
    world.turnsWait = null
    return world.aHost({ startGapMs: 30, pause })
  }
  const sent = () => world.sent.filter(({ words }) => words.includes(WAITED)).length
  return { world, host, id, letGo, closedAndOpened, sent }
}

/** What a window that only reads the conversation's record is told goes at Resume. */
async function toldFromTheRecord(host: RuntimeHost, id: string, reader: RecordingSink) {
  const { handover, queued } = await host.look(id, reader, false)
  expect(handover).toBe('recorded')
  return queued.map(({ text, paused }) => [text, paused])
}

type Press = 'Stop' | 'Close' | 'Stop now' | 'Emergency stop'
const press = async (host: RuntimeHost, id: string, window: World['window'], what: Press) => {
  if (what === 'Stop now') await host.pause('stopTurns', window)
  else if (what === 'Emergency stop') await host.pause('endProcesses', window)
  else if (what === 'Stop') {
    host.noteUserCommand(id, 'interrupted', window)
    await host.interrupt(id, window)
  } else {
    host.noteUserCommand(id, 'closed', window)
    await host.close(id, window)
  }
}

describe('a message that waits while everyone is paused says beforehand what Resume does with it', () => {
  const ways: [string, Press[], 'at work' | 'idle'][] = [
    ['an agent at work', [], 'at work'],
    ['an idle agent', [], 'idle'],
    ['Stop', ['Stop'], 'at work'],
    ['Close', ['Close'], 'at work'],
    ['Close of an idle agent', ['Close'], 'idle'],
    ['Stop now', ['Stop now'], 'at work'],
    ['Emergency stop', ['Emergency stop'], 'at work'],
    ['Close, then Emergency stop', ['Close', 'Emergency stop'], 'at work'],
  ]
  describe.each(ways)('after %s', (_name, presses, state) => {
    it.each(['at once', 'after a quit'] as const)('and Resume %s', async (when) => {
      const { world, host, id, letGo, closedAndOpened, sent } = await atWork()
      if (state === 'idle') await letGo()
      await host.pause('pause', world.window)
      await host.queueMessage(id, WAITED, world.window)
      const stops = presses.map((what) => press(host, id, world.window, what))
      if (presses.length > 0) await letGo()
      await Promise.all(stops)
      const open = when === 'at once' ? host : await closedAndOpened()
      const reader = new RecordingSink('webContents:2')
      // Before its turn in the line of starts after a quit, and after it.
      const told = await toldFromTheRecord(open, id, reader)
      await settle()
      expect(await toldFromTheRecord(open, id, reader)).toEqual(told)
      expect(sent()).toBe(0)

      const personEndedIt = presses.includes('Stop') || presses.includes('Close')
      const goes = !(personEndedIt && when === 'after a quit')
      expect(told).toEqual(goes ? [[WAITED, true]] : [])

      await open.pause('resume', world.window)
      if (when === 'at once' && state === 'at work' && presses.length === 0) await letGo()
      await settle()
      expect(sent()).toBe(goes ? 1 : 0)
      expect(world.store.messagesWaitingIn(id)).toHaveLength(goes ? 0 : 1)
    })
  })
})

describe('a message that waits beside a turn the quit cut', () => {
  installCutFixture()

  it('says that it goes at Resume, before that turn’s program has started again and after', async () => {
    const id = await aTurnRunsIn()
    await now.host.queueMessage(id, WAITED, itsWindow)
    await now.host.closeAll()
    starts(SOON)
    await now.host.pause('pause', itsWindow)
    const reader = new RecordingSink('webContents:2')
    const words = () => ledger(id).flatMap((one) => (one.type === 'user_turn' ? [one.text] : []))
    expect(await toldFromTheRecord(now.host, id, reader)).toEqual([[WAITED, true]])
    await settle()
    expect(await toldFromTheRecord(now.host, id, reader)).toEqual([[WAITED, true]])
    expect(words().join()).not.toContain(WAITED)
    await now.host.pause('resume', itsWindow)
    await expect.poll(() => words().join()).toContain(WAITED)
  })
})

it('a message already on its way when Pause is pressed does not say that it is paused', async () => {
  const { world, host, id, letGo, sent } = await atWork()
  await letGo()
  const handle = world.handles.at(-1)!.handle as SessionHandle
  const send = handle.send.bind(handle)
  let refreshed!: () => void
  const refreshing = new Promise<void>((resolve) => (refreshed = resolve))
  // As Claude does, it shows the message as waiting and refreshes its plugins before it sends it.
  Object.assign(handle, { refreshManagedPlugins: async () => {} })
  handle.send = async (...args) => {
    args[3]?.(() => true)
    await refreshing
    return send(...args)
  }
  const lastTold = () => world.window.liveness.at(-1)?.queued?.map((one) => one.paused)
  const sending = host.send(id, WAITED, world.window)
  await expect.poll(lastTold).toEqual([undefined])
  await host.pause('pause', world.window)
  await host.queueMessage(id, 'And the pots', world.window)
  await expect.poll(lastTold).toEqual([undefined, true])
  refreshed()
  await sending
  await expect.poll(sent).toBe(1)
  await expect.poll(lastTold).toEqual([true])
  await settle()
  expect(world.store.messagesWaitingIn(id).map(({ text }) => text)).toEqual(['And the pots'])
})

describe('when a pause begins or ends', () => {
  it('the window that looked at the record and then started it is not told that it has ended', async () => {
    const { world, host, id, letGo } = await atWork()
    await letGo()
    await press(host, id, world.window, 'Close')
    expect((await host.look(id, world.window, false)).handover).toBe('recorded')
    let end!: () => void
    world.turnsWait = new Promise((resolve) => (end = resolve))
    await host.startAndSend(id, 'And the pots', world.window)
    await expect.poll(() => world.store.theOpenTurn(id)).not.toBeNull()
    // It starts no turn, so what is said of it stays the same through a pause.
    await host.queueMessage(id, WAITED, THE_APP_ITSELF, [], 'notice', {
      appNotice: 'background-work-that-ended-in-a-pause',
    })
    const before = world.window.livenessMessages.length
    await host.pause('pause', world.window)
    await host.pause('resume', world.window)
    await settle()
    const said = world.window.livenessMessages.slice(before)
    expect(said.map(({ liveness }) => liveness.state)).not.toContain('ended')
    end()
  })

  it.each(['runs elsewhere', 'has stopped'])(
    'a window that reads the record of one that %s hears it',
    async (where) => {
      const { world, host, id, closedAndOpened } = await atWork()
      await host.queueMessage(id, WAITED, world.window)
      if (where === 'has stopped') {
        host.noteUserCommand(id, 'closed', world.window)
        void host.close(id, world.window)
      }
      const open = where === 'has stopped' ? await closedAndOpened() : host
      const reader = new RecordingSink('webContents:2')
      expect(await toldFromTheRecord(open, id, reader)).toEqual([])
      const lastTold = () => reader.liveness.at(-1)?.queued?.map((one) => [one.text, one.paused])
      await open.pause('pause', world.window)
      expect(lastTold()).toEqual(where === 'has stopped' ? [] : [[WAITED, true]])
      await open.pause('resume', world.window)
      expect(lastTold()).toEqual([])
    },
  )
})
