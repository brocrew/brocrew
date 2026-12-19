import { peopleOpener, personOpener } from '../helpers/person-opens-session'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { TASK_IS_OPEN } from '../../src/shared/work-report-contracts'
import type { AgentToolset } from '@brobot2/runtime'
import { agentCallerId } from '../../src/main/runtime/conversation-caller'
import { expect } from 'vitest'
import type { SessionStore } from '../../src/main/db/session-store'
import {
  agentToolsFor,
  type AgentToolHost,
  type ToolName,
} from '../../src/main/runtime/agent-tools'
import type { RuntimeEventSink, RuntimeHost } from '../helpers/test-host'
import { callOn, wholeAnswerOn } from '../helpers/call-tool'
import { waitFor } from './f093-host'
import { fixtureLedger, RecordingSink } from './host-fixture'

const definitionOfDone = 'The requested result and its checks are recorded.'

export function newConversationGive(profile: string, title: string, brief: string) {
  return {
    to: 'new',
    conversation_title: title,
    definition_of_done: definitionOfDone,
    profile,
    title,
    brief,
  }
}

export function callNewConversationGive(
  tools: AgentToolset | undefined,
  profile: string,
  title: string,
  brief: string,
) {
  if (tools === undefined) throw new Error('no such tool: give_work')
  return callOn(tools, 'give_work', newConversationGive(profile, title, brief))
}

export async function giveANewWorkerItsFirstTask(
  tools: AgentToolset,
  profile: string,
  title: string,
  brief = title,
) {
  const given = await callNewConversationGive(tools, profile, title, brief)
  expect(given.outcome, JSON.stringify(given)).toBe('ok')
  expect(given.started, JSON.stringify(given)).toBe(true)
  return given
}

export async function giveAndWaitForBriefTurn(
  tools: AgentToolset,
  profile: string,
  title: string,
  ledger: (agent: string) => readonly { type: string }[],
): Promise<{ agent: string; piece: string; label: string }> {
  const given = await giveANewWorkerItsFirstTask(tools, profile, title)
  const agent = given.agent as string
  await waitFor(
    () => ledger(agent).some((event) => event.type === 'turn'),
    'the brief’s turn to end',
  )
  return { agent, piece: given.piece as string, label: given.label as string }
}

export async function openFrontEndChain<FirstHandle, FinalHandle>({
  host,
  nth,
  includeSibling,
  bringIdentityIntoBeing,
  personOpens,
  ledger,
  firstHandle,
  finalHandle,
}: {
  host: RuntimeHost
  nth: number
  includeSibling: boolean
  bringIdentityIntoBeing: (profile: string) => Promise<void>
  personOpens: (profile: string, approval: 'auto') => Promise<string>
  ledger: (conversation: string) => readonly { type: string }[]
  firstHandle: () => FirstHandle
  finalHandle: () => FinalHandle
}) {
  const pmProfile = `pm-${String(nth)}`
  const workerProfile = `worker-${String(nth)}`
  const siblingProfile = `sibling-${String(nth)}`
  await bringIdentityIntoBeing(pmProfile)
  await bringIdentityIntoBeing(workerProfile)
  if (includeSibling) await bringIdentityIntoBeing(siblingProfile)
  const brobot = await personOpens(DEFAULT_PROFILE_ID, 'auto')
  const brobotTools = agentToolsFor(host, brobot)
  const first = await giveAndWaitForBriefTurn(
    brobotTools,
    pmProfile,
    'run the front-end work',
    ledger,
  )
  const ada = first.agent
  const adaHandle = firstHandle()
  const adaTools = agentToolsFor(host, ada)
  const ali = await giveAndWaitForBriefTurn(
    adaTools,
    workerProfile,
    'build the world-clock page',
    ledger,
  )
  return {
    brobot,
    brobotTools,
    ada,
    adaHandle,
    adaTools,
    ali: ali.agent,
    aliHandle: finalHandle(),
    aliPiece: ali.piece,
    aliLabel: ali.label,
    pmProfile,
    workerProfile,
    siblingProfile,
  }
}

/**
 * A PM a person opened, and the `worker` it gave a piece to: the brief is the worker's first turn,
 * in the PM's approval mode, so in `auto` it ends at once and in `ask` it parks on a card.
 * `current` is read at each call.
 */
export function pmAndItsWorkerOn<
  Launch extends { toolset: AgentToolset | undefined; letCloseFinish: () => void },
>(
  current: () => {
    host: RuntimeHost
    window: RuntimeEventSink
    root: string
    lastLaunch: () => Launch
    turnsIn: (conversation: string) => number
  },
) {
  const anotherPm = async (
    approvalMode: 'auto' | 'ask' = 'auto',
  ): Promise<{ pm: string; pmLaunch: Launch }> => {
    const { host, window, root, lastLaunch } = current()
    const { sessionId: pm } = await host.createSession(
      { provider: 'claude', profileId: 'pm', approvalMode, cwd: root },
      window,
    )
    return { pm, pmLaunch: lastLaunch() }
  }
  /** A PM with no child yet, and the identity `worker` in being, so a give starts one. */
  const aPmWithAGrant = async (
    approvalMode: 'auto' | 'ask' = 'auto',
  ): Promise<{ pm: string; pmLaunch: Launch }> => {
    const { host, window, root, lastLaunch } = current()
    const first = await host.createSession(
      { provider: 'claude', profileId: 'worker', approvalMode: 'auto', cwd: root },
      window,
    )
    // This one only sets the profile up: let its close finish, or `close` sits out two timeouts.
    lastLaunch().letCloseFinish()
    await host.close(first.sessionId, window)
    return anotherPm(approvalMode)
  }
  const aPmAndItsWorker = async (approvalMode: 'auto' | 'ask' = 'auto') => {
    const { lastLaunch, turnsIn } = current()
    const { pm, pmLaunch } = await aPmWithAGrant(approvalMode)
    const given = await callNewConversationGive(pmLaunch.toolset, 'worker', 'The work', 'the work')
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    const worker = given.agent as string
    const workerLaunch = lastLaunch()
    if (approvalMode === 'auto') {
      await waitFor(() => turnsIn(worker) > 0, 'the brief’s turn to end')
    }
    return { pm, pmLaunch, worker, workerLaunch }
  }
  return { anotherPm, aPmWithAGrant, aPmAndItsWorker }
}

export function addressedGive<To, Profile>(to: To, profile: Profile, title: string, brief: string) {
  return { to, definition_of_done: definitionOfDone, profile, title, brief }
}

export function callAddressedGive(
  tools: AgentToolset,
  to: string,
  profile: string,
  title: string,
  brief = title,
) {
  return callOn(tools, 'give_work', addressedGive(to, profile, title, brief))
}

export function giveToConversation(to: string, profile: string, title: string, brief: string) {
  return to === 'new'
    ? newConversationGive(profile, title, brief)
    : addressedGive(to, profile, title, brief)
}

export async function openPmWithSeededWorker(
  open: (profile: string) => Promise<string>,
  close: (conversation: string) => Promise<unknown>,
  pmProfile = 'pm',
) {
  await close(await open('worker'))
  return open(pmProfile)
}

export async function readGivenTask(send: () => Promise<Record<string, unknown>>) {
  const answer = await send()
  expect(answer.outcome, JSON.stringify(answer)).toBe('ok')
  const { agent, piece, label } = answer
  return { agent: agent as string, piece: piece as string, label: label as string, answer }
}

export function giveNamedChildTask(
  host: RuntimeHost,
  giver: string,
  profile: string,
  brief: string,
) {
  const tools = agentToolsFor(host, giver)
  return readGivenTask(() => callNewConversationGive(tools, profile, `The ${profile}`, brief))
}

export function ownedFixturePiece(store: SessionStore, owner: string, piece: string) {
  const found = store.piecesOwnedBy(owner).find((one) => one.piece === piece)
  if (found === undefined) throw new Error(`${owner} owns no piece ${piece}`)
  return found
}

export async function giveNotesToAWorkerOnItsCard({
  host,
  window,
  personOpens,
  lastToolset,
  ledger,
}: {
  host: RuntimeHost
  window: RuntimeEventSink
  personOpens: (profile: string) => Promise<{ id: string; tools: AgentToolset }>
  lastToolset: () => AgentToolset | undefined
  ledger: (conversation: string) => readonly { type: string }[]
}) {
  await host.close((await personOpens('worker')).id, window)
  const pm = await personOpens(DEFAULT_PROFILE_ID)
  const given = await callNewConversationGive(pm.tools, 'worker', 'The notes', 'write it')
  expect(given.outcome, JSON.stringify(given)).toBe('ok')
  const worker = given.agent as string
  const workerTools = lastToolset()
  if (workerTools === undefined) throw new Error('no worker toolset')
  const surface = new RecordingSink('webContents:9')
  host.claimSession(worker, surface)
  await waitFor(
    () => ledger(worker).some((event) => event.type === 'permission_request'),
    'the worker to park on its card',
  )
  return { pm, worker, workerTools, piece: given.label as string, surface }
}

export async function giveWorkerAndClaimItsBrief(
  fixture: {
    host: RuntimeHost
    store: SessionStore
    window: RuntimeEventSink
    personOpens: (profile: string) => Promise<string>
  },
  suffix: string,
  title: string,
  brief: string,
) {
  const { host, store, window, personOpens } = fixture
  const profile = `worker${suffix}`
  await host.close(await personOpens(profile), window)
  const pm = await personOpens(`pm${suffix}`)
  const given = await readGivenTask(() =>
    callNewConversationGive(agentToolsFor(host, pm), profile, title, brief),
  )
  const worker = given.agent
  host.claimSession(worker, window)
  await waitFor(
    () => store.events(worker).some(({ event }) => event.type === 'permission_request'),
    'the worker to park on its first turn',
  )
  return { pm, worker, piece: given.piece, label: given.label, title }
}

export async function giveParkedWorker(
  fixture: Parameters<typeof giveWorkerAndClaimItsBrief>[0],
  title: string,
) {
  const given = await giveWorkerAndClaimItsBrief(fixture, '', title, 'migrate')
  const piece = fixture.store.piecesOwnedBy(given.worker)[0]
  if (piece === undefined) throw new Error('no piece')
  expect(piece.piece).toBe(given.piece)
  return { pm: given.pm, worker: given.worker, piece: piece.piece, label: piece.label }
}

export async function giveToSeededWorker(
  host: RuntimeHost,
  window: RuntimeEventSink,
  open: (profile: string) => Promise<string>,
  title: string,
  brief: string,
  pmProfile = 'pm',
) {
  const pm = await openPmWithSeededWorker(open, (id) => host.close(id, window), pmProfile)
  const given = await readGivenTask(() =>
    callNewConversationGive(agentToolsFor(host, pm), 'worker', title, brief),
  )
  return { pm, given }
}

export async function givePagesToWorker(
  call: (
    tools: AgentToolset,
    name: ToolName,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>,
  tools: AgentToolset,
  title: string,
  to: string,
) {
  if (to === 'new') await call(tools, 'create_agent', { profile_slug: 'worker' })
  return call(tools, 'give_work', giveToConversation(to, 'worker', title, title.toLowerCase()))
}

export async function openGiverAndGivePages(
  { host, root, window }: { host: RuntimeHost; root: string; window: RuntimeEventSink },
  settle: () => Promise<unknown>,
  give: (giver: string, title: string, to: string) => Promise<{ ada: string; piece: string }>,
) {
  const { sessionId: brobot } = await host.createSession(
    { provider: 'claude', profileId: DEFAULT_PROFILE_ID, approvalMode: 'auto', cwd: root },
    window,
  )
  await settle()
  const { ada, piece } = await give(brobot, 'Build the pages', 'new')
  return { brobot, ada, piece }
}

export async function openNumberedPmAndGive(
  nth: number,
  seedWorker: (profile: string) => Promise<void>,
  personOpens: (profile: string) => Promise<string>,
  toolsFor: (conversation: string) => AgentToolset,
  title: string,
  brief: string,
) {
  const pmProfile = `pm-${String(nth)}`
  const workerProfile = `worker-${String(nth)}`
  await seedWorker(workerProfile)
  const pm = await personOpens(pmProfile)
  const pmTools = toolsFor(pm)
  const given = await callNewConversationGive(pmTools, workerProfile, title, brief)
  return { pm, pmProfile, pmTools, given }
}

export async function giveWorkerThroughRawTool(
  send: (
    toolset: AgentToolset,
    name: 'give_work',
    args: Record<string, unknown>,
  ) => Promise<{ structured: Record<string, unknown> }>,
  pmTools: AgentToolset,
  lastToolset: () => AgentToolset,
  title: string,
  brief: string,
) {
  const given = await readGivenTask(
    async () =>
      (await send(pmTools, 'give_work', newConversationGive('worker', title, brief))).structured,
  )
  return {
    worker: given.agent,
    pmTools,
    workerTools: lastToolset(),
    piece: given.piece,
    label: given.label,
  }
}

export async function giveWorkWithTitleAsBrief(
  tools: AgentToolset,
  profile: string,
  title: string,
  to = 'new',
) {
  const { agent, piece, label } = await readGivenTask(() =>
    callOn(tools, 'give_work', giveToConversation(to, profile, title, title)),
  )
  return { agent, piece, label }
}

/**
 * Seeds the worker's profile (opens it, then closes that conversation), then opens the PM and gives
 * the worker the task. seedOpens opens the seed when it must differ from personOpens.
 */
export async function giveOpenWorkerTask(
  store: SessionStore,
  personOpens: (profile: string) => Promise<string>,
  lastToolset: () => AgentToolset,
  closeSeed: (seeded: string) => Promise<unknown>,
  title: string,
  brief: string,
  seedOpens: (profile: string) => Promise<string> = personOpens,
) {
  await closeSeed(await seedOpens('worker'))
  const pm = await personOpens('pm')
  const pmTools = lastToolset()
  const given = await readGivenTask(() => callNewConversationGive(pmTools, 'worker', title, brief))
  const worker = given.agent
  const workerTools = lastToolset()
  const open = store.piecesOwnedBy(worker).find((one) => TASK_IS_OPEN[one.state])
  if (open === undefined) throw new Error('the give never opened a piece')
  return { pm, worker, pmTools, workerTools, piece: open.piece }
}

export function spawnFailureFixture(
  world: () => { host: RuntimeHost; root: string; window: RuntimeEventSink },
) {
  const open = personOpener(world, 'auto')
  const call = (caller: string, name: ToolName, args: Record<string, unknown> = {}) =>
    callOn(agentToolsFor(world().host, caller), name, args)
  return {
    callOn: call,
    aPmThatMaySpawn: () =>
      openPmWithSeededWorker(open, (id) => world().host.close(id, world().window)),
    spawnWorker: (pm: string) =>
      call(pm, 'give_work', newConversationGive('worker', 'The work', 'the work')),
  }
}

export const giveLateServiceTask = (host: RuntimeHost, caller: string, under: string) =>
  host.giveWork(
    {
      profile: 'browser-driver',
      title: 'Late',
      brief: 'late',
      under,
      definition_of_done: definitionOfDone,
    },
    { ownerId: agentCallerId(caller) },
  )

export async function givePagesToNewWorker(
  tools: AgentToolset,
  title = 'Build the pages',
  brief = 'build the pages',
) {
  await callOn(tools, 'create_agent', { profile_slug: 'worker' })
  const given = await callNewConversationGive(tools, 'worker', title, brief)
  expect(given, JSON.stringify(given)).toMatchObject({ outcome: 'ok', label: 'W1.1' })
  return given
}

/** BroBot gives `W1.1` to a helper and has been pushed as waiting on it; the stall notice's turn is over. */
export async function aGiverWaitingOnItsHelper(
  rig: {
    host: RuntimeHost
    personOpens: (profileId: string) => Promise<string>
    settle: () => Promise<unknown>
    turnsIn: (conversation: string) => number
    lastSaid: (conversation: string) => unknown
  },
  give: (tools: AgentToolset) => Promise<Record<string, unknown>>,
  helperNamed: string,
) {
  const { host, personOpens, settle, turnsIn, lastSaid } = rig
  const brobot = await personOpens(DEFAULT_PROFILE_ID)
  await settle()
  const brobotTools = agentToolsFor(host, brobot)
  const given = await give(brobotTools)
  expect(given, JSON.stringify(given)).toMatchObject({ outcome: 'ok', label: 'W1.1' })
  const ada = given.agent as string
  await waitFor(() => turnsIn(ada) >= 1 && turnsIn(brobot) >= 1, 'the stall notice’s turn')
  await waitFor(
    () => (lastSaid(brobot) as { is?: string } | undefined)?.is === 'waiting-on-a-worker',
    'the giver to be pushed as waiting on its helper',
  )
  await settle()
  expect(lastSaid(brobot)).toEqual({
    is: 'waiting-on-a-worker',
    on: [helperNamed],
    since: expect.any(Number),
  })
  return { brobot, brobotTools, ada, adaTools: agentToolsFor(host, ada) }
}

export async function givePagesAndWaitForStall(
  { host, root, window }: { host: RuntimeHost; root: string; window: RuntimeEventSink },
  settle: () => Promise<unknown>,
  stallNoticesIn: (conversation: string) => readonly unknown[],
  turnsIn: (conversation: string) => number,
) {
  const { sessionId: brobot } = await host.createSession(
    { provider: 'claude', profileId: DEFAULT_PROFILE_ID, approvalMode: 'auto', cwd: root },
    window,
  )
  await settle()
  const brobotTools = agentToolsFor(host, brobot)
  const given = await givePagesToNewWorker(brobotTools)
  const ada = given.agent as string
  await waitFor(() => stallNoticesIn(brobot).length === 1, 'the giver to be told of the stall')
  await waitFor(() => turnsIn(brobot) >= 1, 'the turn the notice opened')
  await settle()
  return { brobot, brobotTools, ada, piece: given.piece as string }
}

/** Tool calls and ledger reads from the host and store set up for the current test. */
export function giverToolAndLedgerReaders(
  current: () => { host: AgentToolHost; store: Pick<SessionStore, 'events'> },
) {
  const { ledger: events } = fixtureLedger(() => current().store)

  const callFull = (caller: string, name: ToolName, args: Record<string, unknown> = {}) =>
    wholeAnswerOn(agentToolsFor(current().host, caller), name, args)

  const callOn = async (
    caller: string,
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> => (await callFull(caller, name, args)).structured

  const isIdle = (id: string): boolean => {
    const last = events(id)
      .filter((event) => event.type === 'status')
      .at(-1) as { state?: string } | undefined
    return last?.state === 'idle'
  }

  /** What the PROVIDER was handed: the Fake echoes each send as an assistant message. */
  const saidToProvider = (id: string): string[] =>
    events(id)
      .filter((event) => event.type === 'assistant_message')
      .map((event) => (event as { text: string }).text)
      .filter((text) => text.startsWith('echo: '))
      .map((text) => text.slice('echo: '.length))

  return { events, callFull, callOn, isIdle, saidToProvider }
}

/**
 * The giver readers, and the people a test opens by hand: each opened in `mode`, in `root`, through
 * `window`, and closed again by `bringIdentityIntoBeing` so a give can name it.
 */
export function peopleAndGiverReaders(
  current: () => {
    host: RuntimeHost
    store: Pick<SessionStore, 'events'>
    root: string
    window: RuntimeEventSink
  },
  mode: 'ask' | 'auto',
) {
  return { ...giverToolAndLedgerReaders(current), ...peopleOpener(current, mode) }
}
