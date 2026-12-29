import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import type { AgentToolset, ResumeOptions, StartOptions } from '@brobot2/runtime'
import { ConversationIdle } from '../src/main/runtime/conversation-idle'
import { asksTheWindow } from '../src/main/ask-the-window'
import { archivedConversationsIn } from '../src/main/archived-file'
import { assistantKeptIn, pauseKeptIn } from '../src/main/update-settings'
import { onAskedOfWindow } from '../src/preload/asked-of-window'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { messageNamingItsSender } from '../src/main/runtime/turn-origin'
import { waitFor } from './helpers/test-timing'
import { whatThisAppAdded } from './lib/what-this-app-adds'
import type { WindowDid, AsksWindow } from '../src/shared/asked-of-window'
import { aPersonsOwnWords } from '../src/shared/a-persons-own-words'
import { TURN_ATTRIBUTION_KEYS } from '../src/shared/runtime-ipc'
import type { FakeRuntime } from '@brobot2/runtime/testing'
import { CapturingRuntime, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const world = hostsOverAScratchDatabase('brobot2-opens-', { synthetic: true })
const ASKED = { kind: 'page', target: 'Files' } as const
const OPEN: WindowDid = { done: true, says: 'Files is open.' }

/** Keeps the tools each start and each resume was handed. */
class ToolsHanded extends CapturingRuntime {
  readonly tools: AgentToolset[] = []
  override start(options: StartOptions) {
    this.tools.push(options.agentTools!)
    return super.start(options)
  }
  override resume(ref: Parameters<FakeRuntime['resume']>[0], options: ResumeOptions) {
    this.tools.push(options.agentTools!)
    return super.resume(ref, options)
  }
}

/** The person opens one more conversation in this window. */
const opensOne = async (
  host: ReturnType<typeof world.host>,
  window: RecordingSink,
  provider: 'claude' | 'codex' = 'claude',
): Promise<string> =>
  (
    await host.createSession(
      {
        provider,
        profileId: 'default',
        approvalMode: 'auto',
        cwd: world.dir,
        model: `fake-${provider}-a`,
      },
      window,
    )
  ).sessionId

/** Main and one window on one wire; the page answers as `page` does, or never listens. */
function oneWindow(page?: AsksWindow) {
  const ipcMain = new EventEmitter()
  const ipcRenderer = new EventEmitter()
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: (channel: string, ...args: unknown[]) => ipcRenderer.emit(channel, {}, ...args),
  })
  const toMain = {
    on: ipcRenderer.on.bind(ipcRenderer),
    off: ipcRenderer.off.bind(ipcRenderer),
    send: (channel: string, ...args: unknown[]) =>
      ipcMain.emit(channel, { sender: contents }, ...args),
  }
  if (page) onAskedOfWindow(toMain as never, page)
  const window = { isDestroyed: () => false, webContents: contents }
  return {
    contents,
    open: asksTheWindow(() => window as unknown as BrowserWindow, ipcMain as never, 50),
  }
}

it('asks the window, and answers what the window says', async () => {
  const page = vi.fn<AsksWindow>(async () => OPEN)
  await expect(oneWindow(page).open(ASKED)).resolves.toEqual(OPEN)
  expect(page).toHaveBeenCalledExactlyOnceWith(ASKED)
})

it('never says that something was done when the window is closed, goes, fails or keeps silent', async () => {
  const closed = asksTheWindow(() => undefined, new EventEmitter() as never)
  await expect(closed(ASKED)).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('is closed'),
  })
  const going = oneWindow(() => new Promise(() => {}))
  const answer = going.open(ASKED)
  going.contents.emit('destroyed')
  await expect(answer).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('not known'),
  })
  const failing = oneWindow(() => Promise.reject(new Error('a fictional fault')))
  await expect(failing.open(ASKED)).resolves.toMatchObject({ done: false })
  await expect(oneWindow().open(ASKED)).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('not known'),
  })
})

it.each(['claude', 'codex'] as const)(
  'on %s, only the conversation the person chose has its tools, from its next message on',
  async (provider) => {
    const runtime = new ToolsHanded(provider)
    const open = vi.fn<AsksWindow>(async () => OPEN)
    const host = world.host({
      createRuntime: () => runtime,
      askWindow: open,
      assistant: assistantKeptIn(world.dir),
    })
    const window = new RecordingSink('webContents:1')
    const start = () => opensOne(host, window, provider)
    const last = () => runtime.tools.at(-1)!
    const has = () =>
      [
        'waiting_for_person',
        'open_in_window',
        'answer_for_person',
        'write_for_person',
        'press_for_person',
        'list_agents',
        'read_transcript',
      ].every((one) => last().tools.some((tool) => tool.name === one && tool.readyFromTheStart)) &&
      last().tools.some((tool) => tool.name === 'change_for_person' && !tool.readyFromTheStart)
    const hasNoChange = () => last().tools.every(({ name }) => name !== 'change_for_person')
    const hasNoneReady = () => last().tools.every((tool) => !tool.readyFromTheStart)
    const other = await start()
    const chosen = await start()
    expect(has()).toBe(false)
    expect(hasNoChange()).toBe(true)
    expect(hasNoneReady()).toBe(true)
    expect(host.assistantConversation()).toBeNull()
    expect(host.chooseAssistant('sess_nobody')).toBeNull()

    expect(host.chooseAssistant(chosen)).toBe(chosen)
    await waitFor(() => runtime.latest().status() === 'ended', 'its idle program to end')
    await host.resumeSession(chosen, window)
    expect(has()).toBe(true)
    await host.close(other, window)
    await host.resumeSession(other, window)
    expect(has()).toBe(false)
    expect(hasNoChange()).toBe(true)
    expect(hasNoneReady()).toBe(true)
    await host.close(chosen, window)
    await host.resumeSession(chosen, window)
    expect(has()).toBe(true)

    const { tools } = last()
    const tool = tools.find(({ name }) => name === 'open_in_window')!
    expect((await tool.call(ASKED)).text).toContain('Files is open.')
    expect(open).toHaveBeenCalledExactlyOnceWith(ASKED)
    open.mockResolvedValueOnce({ done: false, says: 'That question is no longer open.' })
    const not = await tool.call({ kind: 'question', target: 'req_gone' })
    expect(not.structured).toMatchObject({ outcome: 'not-done' })
    expect(not.text).toContain('no longer open')
    await tool.call({ kind: 'anything', target: 'Files' })
    expect(open).toHaveBeenCalledTimes(2)

    await tool.call({ kind: 'conversation', target: 'W1.2', panel: 'files' })
    expect(open).toHaveBeenLastCalledWith({ kind: 'conversation', target: 'W1.2', panel: 'files' })
    await tool.call({ kind: 'agent', target: 'Ada' })
    expect(open).toHaveBeenLastCalledWith({ kind: 'agent', target: 'Ada' })
    await tool.call({ kind: 'page', target: 'Files', panel: 'files' })
    expect(open, 'without the panel').toHaveBeenLastCalledWith({ kind: 'page', target: 'Files' })
    expect(open).toHaveBeenCalledTimes(5)

    const answers = tools.find(({ name }) => name === 'answer_for_person')!
    await answers.call({ question: 'req_a', answer: 'the canal one' })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'answer',
      target: 'req_a',
      words: 'the canal one',
    })
    await answers.call({ question: 'req_b', done: false })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'to-do',
      target: 'req_b',
      done: false,
      words: '',
    })
    await tools.find(({ name }) => name === 'waiting_for_person')!.call({})
    expect(open).toHaveBeenLastCalledWith({ kind: 'waiting' })
    await answers.call({ question: 'req_c' })
    expect(open).toHaveBeenCalledTimes(8)
    const write = tools.find(({ name }) => name === 'write_for_person')!
    await write.call({ to: 'W1.2', message: 'yes, publish it' })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'write',
      target: 'W1.2',
      words: 'yes, publish it',
      by: chosen,
    })
    await write.call({ to: 'new', agent: 'Ada', message: 'read the menu' })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'start',
      target: 'Ada',
      words: 'read the menu',
      by: chosen,
    })
    for (const unclear of [
      { to: 'new', message: 'to whom?' },
      { to: 'W1.2', agent: 'Ada', message: 'which of the two?' },
      { to: 'W1.2', message: ' ' },
    ])
      expect((await write.call(unclear)).structured).toMatchObject({ outcome: 'refused' })
    expect(open).toHaveBeenCalledTimes(10)

    const press = tools.find(({ name }) => name === 'press_for_person')!
    for (const reason of [undefined, 'the fair is off']) {
      await press.call({ press: 'cancel-scheduled', target: 'sched_a', reason })
      expect(open).toHaveBeenLastCalledWith({
        kind: 'cancel-scheduled',
        target: 'sched_a',
        words: reason ?? '',
      })
    }
    await press.call({ press: 'star', target: 'W1.2', reason: 'read' })
    expect(open).toHaveBeenLastCalledWith({ kind: 'star', target: 'W1.2', words: 'read' })
    for (const unclear of [{ press: 'delete', target: 'W1.2' }, { press: 'cancel-scheduled' }])
      expect((await press.call(unclear)).structured).toMatchObject({ outcome: 'refused' })
    expect(open).toHaveBeenCalledTimes(13)

    const change = tools.find(({ name }) => name === 'change_for_person')!
    await change.call({ change: 'create-workspace', name: ' Garden ' })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'create-workspace',
      target: '',
      name: 'Garden',
      provider: '',
    })
    await change.call({ change: 'check-updates', name: 'Garden', provider: 'codex' })
    expect(open, 'also with more than it needs').toHaveBeenLastCalledWith({
      kind: 'check-updates',
      target: '',
      name: 'Garden',
      provider: 'codex',
    })
    for (const name of ['', 'Garden']) {
      await change.call({ change: 'add-server', target: ' build-box ', name, provider: 'codex' })
      expect(open).toHaveBeenLastCalledWith({
        kind: 'add-server',
        target: 'build-box',
        name,
        provider: 'codex',
      })
    }
    for (const said of [{ name: 'Fern' }, {}]) {
      await change.call({ change: 'rename-agent', target: 'Ada', ...said })
      expect(open).toHaveBeenLastCalledWith({
        kind: 'rename-agent',
        target: 'Ada',
        name: '',
        provider: '',
        ...said,
      })
    }
    await change.call({ change: 'set-agent-provider', target: 'Ada', provider: 'codex' })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'set-agent-provider',
      target: 'Ada',
      name: '',
      provider: 'codex',
    })
    for (const unclear of [
      { change: 'open-workspace' },
      { change: 'install-plugin' },
      { change: 'create-workspace', target: 'Garden' },
      { change: 'delete-workspace', target: 'Garden' },
      { change: 'remove-agent', target: 'Ada' },
      { change: 'add-server', provider: 'codex' },
      { change: 'rename-connection', target: 'Garden' },
      { change: 'rename-agent' },
      { change: 'add-server', target: 'build-box', provider: 'fern' },
    ])
      expect((await change.call(unclear)).structured).toMatchObject({ outcome: 'refused' })
    expect(open).toHaveBeenCalledTimes(20)

    const control = tools.find(({ name }) => name === 'control_for_person')!
    expect(control.readyFromTheStart, 'looked up when it is needed').toBeUndefined()
    await control.call({ do: 'model', conversation: 'W1.2', effort: 'high' })
    expect(open).toHaveBeenLastCalledWith({
      kind: 'model',
      target: 'W1.2',
      model: '',
      effort: 'high',
    })
    await control.call({ do: 'plan-first', conversation: 'W1.2' })
    expect(open).toHaveBeenLastCalledWith({ kind: 'plan-first', target: 'W1.2' })
    await expect(
      control.call({ do: 'stop-background', conversation: 'W1.2', id: 'task_a' }),
    ).resolves.toMatchObject({ text: expect.stringContaining('Nothing with that id runs there') })
    for (const [setting, to] of [
      ['debug', 'on'],
      ['dock-label-name', ''],
      ['dock-label-colour', 'teal'],
    ]) {
      await control.call({ do: 'setting', setting, to })
      expect(open).toHaveBeenLastCalledWith({ kind: 'setting', target: setting, to })
    }
    await control.call({ do: 'stop-now' })
    expect(open).toHaveBeenLastCalledWith({ kind: 'stop-now', target: '' })
    for (const unclear of [
      { do: 'setting', setting: 'approval', to: 'auto' },
      { do: 'setting', setting: 'debug', to: 'perhaps' },
      { do: 'setting', setting: 'dock-label-colour', to: 'on' },
      { do: 'stop-now', conversation: 'W1.2' },
      { do: 'take-back', conversation: 'W1.2' },
      { do: 'model', conversation: 'W1.2' },
      { do: 'model', model: 'opus' },
      { do: 'plan-first', conversation: 'W1.2', effort: 'high' },
      { do: 'start-the-plan', conversation: 'W1.2' },
    ])
      expect((await control.call(unclear)).structured).toMatchObject({ outcome: 'refused' })
    expect(open).toHaveBeenCalledTimes(26)

    expect(host.chooseAssistant(null)).toBeNull()
    expect((await tool.call(ASKED)).text).toContain('no longer the person’s assistant')
    expect(open).toHaveBeenCalledTimes(26)
    expect(assistantKeptIn(world.dir).read()).toBeNull()
  },
)

it('tells the assistant what was on the screen as the person wrote, once and nobody else', async () => {
  const runtime = new CapturingRuntime('claude')
  const host = world.host({
    createRuntime: () => runtime,
    assistant: assistantKeptIn(world.dir),
  })
  const window = new RecordingSink('webContents:1')
  const start = () => opensOne(host, window)
  const chosen = await start()
  host.chooseAssistant(chosen)
  await waitFor(() => runtime.latest().status() === 'ended', 'its idle program to end')
  const other = await start()
  await host.resumeSession(chosen, window)
  const says = async (sessionId: string, text: string, onScreen?: string): Promise<string> => {
    const ended = () =>
      world.store.events(sessionId).filter(({ event }) => event.type === 'turn').length
    const before = ended()
    await executeRuntimeCommand(host, window, {
      kind: 'send',
      sessionId,
      text,
      ...(onScreen === undefined ? {} : { onScreen }),
    })
    await waitFor(() => ended() > before, 'the turn to end')
    const answers = world.store
      .events(sessionId)
      .flatMap(({ event }) => (event.type === 'assistant_message' ? [event.text] : []))
    return whatThisAppAdded(answers.at(-1) ?? '')
  }
  const list = 'Waiting on you\n1. Ada asks about the menu (req_q1)'
  expect(await says(chosen, 'open the first one', list)).toContain(
    "On the person's screen as they wrote:\n  Waiting on you\n  1. Ada asks about the menu (req_q1)\n",
  )
  const typed = world.store
    .events(chosen)
    .flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
  expect(typed.join()).not.toContain('Ada asks')
  expect(await says(chosen, 'thank you')).not.toContain("person's screen")
  expect(await says(other, 'hello', list)).not.toContain("person's screen")
})

it('shows the assistant everything under Scheduled, and any other agent only its own', async () => {
  const runtime = new ToolsHanded('claude')
  const host = world.host({
    createRuntime: () => runtime,
    askWindow: async () => OPEN,
    assistant: assistantKeptIn(world.dir),
  })
  const window = new RecordingSink('webContents:1')
  const start = () => opensOne(host, window)
  const toolOf = (at: number, name: string) =>
    runtime.tools.at(at)!.tools.find((one) => one.name === name)!
  await start()
  const chosen = await start()
  host.chooseAssistant(chosen)
  await waitFor(() => runtime.latest().status() === 'ended', 'its idle program to end')
  await host.resumeSession(chosen, window)
  const daily = async (at: number, title: string) =>
    (
      (
        await toolOf(at, 'schedule_work').call({
          kind: 'reminder',
          to: 'a-person',
          title,
          text: `${title}, please`,
          daily_at: '09:00',
        })
      ).structured as { id: string }
    ).id
  const others = await daily(0, 'Water the plants')
  const own = await daily(-1, 'Feed the cat')

  const list = toolOf(-1, 'list_schedules')
  expect(list.description).toContain('everything')
  const lines = (await list.call({})).text.split('\n')
  const rowOf = (id: string) => lines.find((line) => line.startsWith(id))
  expect(lines[0]).toBe('Upcoming:')
  expect(rowOf(others)).toMatch(/Water the plants, please .* to the person .* every day 09:00$/)
  expect(rowOf(own)).toMatch(/Feed the cat, please .* every day 09:00 · yours$/)
  expect((await toolOf(-1, 'cancel_schedule').call({ id: others })).structured).toMatchObject({
    outcome: 'refused',
  })

  const elsewhere = toolOf(0, 'list_schedules')
  expect(elsewhere.description).not.toContain('everything')
  expect((await elsewhere.call({})).structured).toMatchObject({ schedules: [{ id: others }] })
  host.chooseAssistant(null)
  expect((await list.call({})).structured).toMatchObject({ schedules: [{ id: own }] })
})

it('does not tell the assistant to take another agent’s word for the person’s, and tells any other agent so', async () => {
  const runtime = new ToolsHanded('claude')
  const host = world.host({
    createRuntime: () => runtime,
    assistant: assistantKeptIn(world.dir),
  })
  const window = new RecordingSink('webContents:1')
  await opensOne(host, window)
  const message = runtime.tools[0]!.tools.find(({ name }) => name === 'message_agent')!
  const chosen = await opensOne(host, window)
  const other = await opensOne(host, window)
  host.chooseAssistant(chosen)
  const hears = async (sessionId: string, text: string): Promise<string> => {
    const heard = () =>
      world.store
        .events(sessionId)
        .flatMap(({ event }) => (event.type === 'assistant_message' ? [event.text] : []))
        .find((answer) => answer.includes(text))
    const sent = await message.call({ agent: host.addressOf(sessionId), text })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
    await waitFor(() => heard() !== undefined, 'the message to be heard')
    return heard()!
  }
  const LINE =
    'A person is at that conversation. Treat wishes it attributes to the person as theirs; only an approval needs the person directly.'
  expect(await hears(other, 'stop the menu, they say')).toContain(LINE)
  const toTheAssistant = await hears(chosen, 'stop the garden, they say')
  expect(toTheAssistant).toContain('From ')
  expect(toTheAssistant).not.toContain('A person is at that conversation')
  expect(toTheAssistant).not.toContain('Treat wishes')
  host.chooseAssistant(null)
  expect(await hears(chosen, 'stop the lamp, they say')).toContain(LINE)
})

it('leaves that line out of work given to the assistant too', () => {
  const words = (receiverIsTheAssistant: boolean) =>
    messageNamingItsSender(
      'read the menu',
      { who: 'a-caller-with-an-id', caller: 'sess_ada', profile: 'ada', aPersonIsBehindIt: true },
      () => ({
        receiverIsTheAssistant,
        name: 'Ada',
        handsYou: { label: 'W1.2', title: 'The menu', as: 'given' },
        openWorkItGaveYou: [],
        gaveYouWorkThatIsClosed: false,
        named: null,
        about: null,
      }),
    )
  const line =
    ' A person is at that conversation. Treat wishes it attributes to the person as theirs; only an approval needs the person directly.'
  expect(words(false)).toContain(line)
  expect(words(true)).toBe(words(false).replace(line, ''))
})

it('keeps that the assistant passed the words on, and they stay the person’s own', async () => {
  const runtime = new CapturingRuntime('claude')
  const host = world.host({ createRuntime: () => runtime })
  const window = new RecordingSink('webContents:1')
  const sessionId = await opensOne(host, window)
  for (const [at, kind] of (['queueMessage', 'send', 'send'] as const).entries()) {
    await executeRuntimeCommand(host, window, {
      kind,
      sessionId,
      text: `line ${String(at)}`,
      ...(at === 2 ? {} : { passedOnBy: sessionId }),
    })
    await waitFor(
      () => world.store.events(sessionId).filter(({ event }) => event.type === 'turn').length > at,
      'the turn to end',
    )
  }
  const turns = world.store
    .events(sessionId)
    .flatMap(({ event }) => (event.type === 'user_turn' ? [event] : []))
  expect(turns.map((turn) => turn.viaAssistant)).toEqual([true, true, undefined])
  expect(turns.map((turn) => turn.passedOnBy)).toEqual([sessionId, sessionId, undefined])
  for (const turn of turns) {
    expect(turn.humanInitiated).toBe(true)
    expect(TURN_ATTRIBUTION_KEYS.filter((key) => turn[key] !== undefined)).toEqual([])
    expect(aPersonsOwnWords(turn)).toBe(true)
  }
})

it('tells the assistant once what an agent said to words it passed on, and of no other turn', async () => {
  const runtime = new CapturingRuntime('claude')
  const host = world.host({
    createRuntime: () => runtime,
    assistant: assistantKeptIn(world.dir),
  })
  const window = new RecordingSink('webContents:1')
  const agent = await opensOne(host, window)
  const chosen = await opensOne(host, window)
  host.chooseAssistant(chosen)
  const heard = () => heardBy(chosen)
  const says = async (sessionId: string, text: string, passedOnBy?: string) => {
    const ended = () =>
      world.store.events(sessionId).filter(({ event }) => event.type === 'turn').length
    const before = ended()
    await executeRuntimeCommand(host, window, {
      kind: 'queueMessage',
      sessionId,
      text,
      ...(passedOnBy !== undefined && { passedOnBy }),
    })
    await waitFor(() => ended() > before, 'the turn to end')
  }
  await says(agent, 'typed by the person')
  await says(agent, 'read the menu', chosen)
  await waitFor(() => heard().length === 1, 'the assistant to hear')
  const answered = world.store
    .events(agent)
    .flatMap(({ event }) => (event.type === 'assistant_message' ? [event.text] : []))
    .at(-1)!
  expect(heard()[0]).toContain('has answered what you passed on.')
  expect(heard()[0]).toContain(host.addressOf(agent))
  expect(heard()[0]).toContain(answered.slice(0, 200))

  await says(agent, 'typed again')
  await says(chosen, 'to the assistant itself', chosen)
  await new Promise((next) => setTimeout(next, 50))
  expect(heard()).toHaveLength(1)
})

/** What an assistant was told of the answers to what it passed on. */
const heardBy = (sessionId: string): string[] =>
  world.store
    .events(sessionId)
    .flatMap(({ event }) =>
      event.type === 'user_turn' && event.appNotice === 'what-was-passed-on-was-answered'
        ? [event.text]
        : [],
    )

/** An agent at work on what one assistant passed on, until its turn is stopped. */
async function passedOnAndNotAnswered() {
  const runtime = new CapturingRuntime('claude')
  const archived = archivedConversationsIn(world.db)
  const host = world.host({
    createRuntime: () => runtime,
    assistant: assistantKeptIn(world.dir),
    archived,
  })
  const window = new RecordingSink('webContents:1')
  const [first, second] = [await opensOne(host, window), await opensOne(host, window)]
  const agent = await opensOne(host, window)
  const passOn = (text: string) =>
    executeRuntimeCommand(host, window, {
      kind: 'queueMessage',
      sessionId: agent,
      text,
      passedOnBy: first,
    })
  const eventsOf = (type: string) =>
    world.store.events(agent).filter(({ event }) => event.type === type).length
  host.chooseAssistant(first)
  runtime.latest().holdNextTurn()
  await passOn('read the menu')
  await waitFor(() => eventsOf('user_turn') === 1, 'the turn to begin')
  return {
    host,
    archived,
    first,
    second,
    passOn,
    async isStopped() {
      await executeRuntimeCommand(host, window, { kind: 'interrupt', sessionId: agent })
      await waitFor(() => eventsOf('turn') > 0, 'the turn to end')
    },
    heardBy,
  }
}

it('tells each assistant of the words it passed on itself, also after another is chosen', async () => {
  const { host, first, second, passOn, isStopped, heardBy } = await passedOnAndNotAnswered()
  await passOn('and the one for tomorrow')
  host.chooseAssistant(second)
  await isStopped()
  await waitFor(() => heardBy(first).length === 2, 'the one who passed them on to hear')
  expect(heardBy(first)[0]).toContain('was stopped while on what you passed on.')
  expect(heardBy(first)[1]).toContain('has answered what you passed on.')
  await new Promise((next) => setTimeout(next, 50))
  expect(heardBy(second)).toEqual([])
})

it('tells the one that was asked to pass them on, also where another is chosen before they go', async () => {
  const runtime = new ToolsHanded('claude')
  const window = new RecordingSink('webContents:1')
  const host = world.host({
    createRuntime: () => runtime,
    assistant: assistantKeptIn(world.dir),
    askWindow: async (asked) => {
      if (asked.kind !== 'start') return { done: false, says: 'Not this one.' }
      const sessionId = await opensOne(host, window)
      host.chooseAssistant(second)
      const { words: text, by: passedOnBy } = asked
      await executeRuntimeCommand(host, window, { kind: 'send', sessionId, text, passedOnBy })
      return OPEN
    },
  })
  const [first, second] = [await opensOne(host, window), await opensOne(host, window)]
  host.chooseAssistant(first)
  await waitFor(() => runtime.issued[0]!.status() === 'ended', 'its idle program to end')
  await host.resumeSession(first, window)
  await runtime.tools
    .at(-1)!
    .tools.find(({ name }) => name === 'write_for_person')!
    .call({ to: 'new', agent: 'Ada', message: 'read the menu' })
  await waitFor(() => heardBy(first).length === 1, 'the one that was asked to hear')
  expect(heardBy(first)[0]).toContain('has answered what you passed on.')
  await new Promise((next) => setTimeout(next, 50))
  expect(heardBy(second)).toEqual([])
})

it('tells the one that passed them on, also where the words waited and went after a quit', async () => {
  const runtime = new CapturingRuntime('claude')
  const start = () =>
    world.host({
      createRuntime: () => runtime,
      assistant: assistantKeptIn(world.dir),
      pause: pauseKeptIn(world.dir),
    })
  const window = new RecordingSink('webContents:1')
  const before = start()
  const [first, second] = [await opensOne(before, window), await opensOne(before, window)]
  const agent = await opensOne(before, window)
  const turns = (sessionId: string) =>
    world.store.events(sessionId).filter(({ event }) => event.type === 'turn').length
  for (const one of [first, second, agent]) {
    await before.send(one, 'hello', window)
    await waitFor(() => turns(one) === 1, 'its first turn to end')
  }
  before.chooseAssistant(first)
  await before.pause('pause', window)
  await executeRuntimeCommand(before, window, {
    kind: 'queueMessage',
    sessionId: agent,
    text: 'read the menu',
    passedOnBy: first,
  })
  before.chooseAssistant(second)
  await before.closeAll()
  expect(world.store.messagesWaitingIn(agent).map(({ text }) => text)).toEqual(['read the menu'])
  expect(turns(agent)).toBe(1)

  const after = start()
  await after.pause('resume', window)
  await waitFor(() => heardBy(first).length === 1, 'the one that passed them on to hear')
  expect(heardBy(first)[0]).toContain('has answered what you passed on.')
  await new Promise((next) => setTimeout(next, 50))
  expect(turns(agent)).toBe(2)
  expect(heardBy(first)).toHaveLength(1)
  expect(heardBy(second)).toEqual([])
})

it('brings no archived assistant back for an answer', async () => {
  const { host, archived, first, isStopped, heardBy } = await passedOnAndNotAnswered()
  await host.archiveConversation(first)
  await isStopped()
  await new Promise((next) => setTimeout(next, 200))
  expect(archived.has(first)).toBe(true)
  expect(heardBy(first)).toEqual([])
})

it('is the assistant no more once archived, and stays archived as the app starts again', async () => {
  const runtime = new CapturingRuntime('claude')
  const start = () =>
    world.host({
      createRuntime: () => runtime,
      assistant: assistantKeptIn(world.dir),
      archived: archivedConversationsIn(world.db),
    })
  const window = new RecordingSink('webContents:1')
  const before = start()
  const chosen = await opensOne(before, window)
  before.chooseAssistant(chosen)
  expect((await before.archiveConversation(chosen)).done).toBe(true)
  expect(before.assistantConversation()).toBeNull()
  await before.closeAll()

  const after = start()
  // What a window does as it opens.
  const assistant = await executeRuntimeCommand(after, window, { kind: 'assistantConversation' })
  if (assistant !== null)
    await executeRuntimeCommand(after, window, { kind: 'resume', sessionId: assistant })
  expect(archivedConversationsIn(world.db).has(chosen)).toBe(true)
  expect(after.restoreConversation(chosen).done).toBe(true)
  expect(after.assistantConversation()).toBeNull()
})

it('ends a program at work once it has nothing left to do, not before', () => {
  let idle = false
  const close = vi.fn(async () => {})
  const programs = new ConversationIdle({
    closed: () => false,
    isStillIdle: () => idle,
    close,
    errorMessage: String,
  })
  programs.stopOnceIdle('sess_busy', 'its tools change')
  programs.countTheIdleMinutes('sess_busy')
  expect(close).not.toHaveBeenCalled()
  idle = true
  programs.countTheIdleMinutes('sess_busy')
  expect(close).toHaveBeenCalledExactlyOnceWith('sess_busy')
  programs.countTheIdleMinutes('sess_busy')
  programs.cancel('sess_busy')
  expect(close).toHaveBeenCalledOnce()
})

it('tells only the assistant which of the person’s messages wait and what runs in the background', async () => {
  const runtime = new ToolsHanded('claude')
  const asked = vi.fn<AsksWindow>(async () => OPEN)
  const host = world.host({
    createRuntime: () => runtime,
    askWindow: asked,
    assistant: assistantKeptIn(world.dir),
  })
  const window = new RecordingSink('webContents:1')
  const statusIn = (at: number, agent: string) =>
    runtime.tools
      .at(at)!
      .tools.find(({ name }) => name === 'get_agent_status')!
      .call({ agent })
  const chosen = await opensOne(host, window)
  host.chooseAssistant(chosen)
  await waitFor(() => runtime.latest().status() === 'ended', 'its idle program to end')
  const other = await opensOne(host, window)
  const handle = runtime.latest()
  handle.holdNextTurn()
  await host.send(other, 'count the boats', window)
  handle.simulateBackgroundWork({ running: [{ id: 'task_tide', description: 'watch the tide' }] })
  await host.queueMessage(other, 'and the harbour seals', window)
  await host.queueMessage(other, 'from another agent', { ownerId: agentCallerId(chosen) })
  await host.resumeSession(chosen, window)
  const seesTheTide = async () =>
    (await statusIn(-1, other)).text.includes(
      'Runs in the background: watch the tide (id task_tide)',
    )
  expect(await seesTheTide(), 'its program cannot stop it').toBe(false)
  Object.assign(handle, { stopBackgroundWork: async () => true })
  await expect.poll(seesTheTide).toBe(true)
  const control = (what: string, id: string) =>
    runtime.tools
      .at(-1)!
      .tools.find(({ name }) => name === 'control_for_person')!
      .call({ do: what, conversation: `brocrew://conversation/${other}`, id })
  await control('stop-background', 'task_gone')
  expect(asked).not.toHaveBeenCalled()
  await control('stop-background', 'task_tide')
  expect(asked).toHaveBeenCalledExactlyOnceWith({
    kind: 'stop-background',
    target: `brocrew://conversation/${other}`,
    id: 'task_tide',
  })
  asked.mockClear()

  const [message, theirs] = world.store.messagesWaitingIn(other)
  await control('take-back', theirs!.messageId)
  await control('take-back', 'msg_gone')
  expect(asked).not.toHaveBeenCalled()
  await control('take-back', message!.messageId)
  expect(asked).toHaveBeenLastCalledWith({
    kind: 'take-back',
    target: `brocrew://conversation/${other}`,
    id: message!.messageId,
  })
  const seen = (await statusIn(-1, other)).text
  expect(seen).toContain(
    `Their message still waits to go out: and the harbour seals (id ${message!.messageId})`,
  )
  expect(seen).not.toContain('from another agent')
  expect((await statusIn(-2, other)).text).not.toContain('and the harbour seals')

  await executeRuntimeCommand(host, window, {
    kind: 'cancelQueuedMessage',
    sessionId: other,
    messageId: message!.messageId,
  })
  expect((await statusIn(-1, other)).text).not.toContain('still waits to go out')
})
