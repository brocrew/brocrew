import { afterEach, expect, it, vi } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import { useRuntimeNavigation } from '../src/renderer/src/composables/useRuntimeNavigation'
import { usePaneAgentState } from '../src/renderer/src/composables/usePaneAgentState'
import { useComposerFacts } from '../src/renderer/src/composables/useComposerFacts'
import { useHeaderStanding } from '../src/renderer/src/composables/useHeaderStanding'
import { sessionPanel } from '../src/renderer/src/lib/session-panel'
import { createAttachmentBook, draftKey } from '../src/renderer/src/lib/drafts'
import { useSurface } from '../src/renderer/src/composables/useSurface'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import type { SessionRecord } from '../src/renderer/src/lib/session-record'
import type {
  ResumedSession,
  ReleasedSession,
  SessionLivenessMessage,
} from '../src/shared/runtime-ipc'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { fakeBridge } from './lib/session-store-double'
import { deferredRelease } from './helpers/test-timing'

const mounted = vi.hoisted(() => [] as Array<() => Promise<void>>)
vi.mock('vue', async (original) => ({
  ...(await original<typeof import('vue')>()),
  onMounted: (run: () => Promise<void>) => mounted.push(run),
  onUnmounted: () => {},
  provide: () => {},
}))

afterEach(() => {
  mounted.length = 0
  vi.unstubAllGlobals()
})

const timesShown = (record: Readonly<SessionRecord> | null): number =>
  (record?.control.items ?? []).filter((item) => 'text' in item && item.text === 'Keep working.')
    .length

it.each<{ held: boolean; owner: string; helper?: true }>([
  { held: false, owner: 'restored' },
  { held: true, owner: 'restored' },
  { held: true, owner: 'restored', helper: true },
  { held: false, owner: 'another-window' },
  { held: true, owner: 'departed' },
  { held: true, owner: 'navigated-away' },
  { held: false, owner: 'retry' },
  { held: false, owner: 'handed-back' },
  { held: false, owner: 'retry-navigated-away' },
])(
  'restores the saved server conversation without stealing or retaining a departed window ($held, $owner, $helper)',
  async ({ held, owner, helper }) => {
    const retries = owner.startsWith('retry')
    const f = fixture('drop')
    const original = f.host()
    const oldWindow = new RecordingSink('old-window')
    const id = await create(original, oldWindow, f.connection.id)
    await executeRuntimeCommand(original, oldWindow, {
      kind: 'send',
      sessionId: id,
      text: 'Keep working.',
    })
    await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
    const providerHandle = await f.start.mock.results[0]!.value
    const sentAgain = vi.spyOn(providerHandle, 'send')
    const interrupted = vi.spyOn(providerHandle, 'interrupt')
    await original.recordOpenForQuit()
    await original.closeAll()
    if (helper) vi.spyOn(f.world.store, 'parentOf').mockReturnValue('fictional-giver')
    f.nextLink()
    const reply = deferredRelease()
    const attached = deferredRelease()
    const acceptAttached = deferredRelease()
    const reconnect = vi.fn(async () => {
      if (held) await reply.promise
    })
    f.holdReconnectReply(reconnect)
    if (retries) f.close()
    const app = f.host(true)
    const scope = effectScope()
    try {
      if (retries) await vi.waitFor(() => expect(app.unclaimedSessions()).toHaveLength(0))
      else await vi.waitFor(() => expect(reconnect).toHaveBeenCalledOnce())
      if (!held && !retries)
        await vi.waitFor(() =>
          expect(app.unclaimedSessions().some((one) => one.sessionId === id && one.running)).toBe(
            true,
          ),
        )
      const gestures = new EventTarget()
      vi.stubGlobal('window', gestures)
      vi.stubGlobal('localStorage', { getItem: () => id, setItem() {} })
      const sink = new RecordingSink('restored-window')
      const other = new RecordingSink('another-window')
      if (owner === 'another-window') await app.look(id, other, true)
      const bridge = fakeBridge()
      let holdAttached = false
      bridge.look = async (input) => {
        const result = (await executeRuntimeCommand(app, sink, {
          kind: 'look',
          ...input,
        })) as ResumedSession
        if (holdAttached && result.handover === 'attached') {
          attached.release()
          await acceptAttached.promise
        }
        return result
      }
      bridge.release = async (input) =>
        (await executeRuntimeCommand(app, sink, { kind: 'release', ...input })) as ReleasedSession
      bridge.stopLooking = async (input) => app.stopLooking(input.sessionId, sink.ownerId)
      sink.send = (message) =>
        bridge.__emit(message.sessionId, message.ordinal, message.event, message.at)
      const livenessMessages: SessionLivenessMessage[] = []
      sink.sendLiveness = (message) => {
        livenessMessages.push(message)
        if (message.liveness.state !== 'disconnected')
          bridge.__liveness(message.sessionId, message.liveness.state, message.liveness, message)
      }
      const store = createSessionStore(bridge)
      const shown = scope.run(() => {
        const surface = useSurface(store)
        type Inputs = Parameters<typeof useRuntimeNavigation>[0]
        useRuntimeNavigation({
          store,
          ...surface,
          onScreenNow: computed(() =>
            surface.place.value === null ? surface.activeId.value : null,
          ),
          agentStore: { identities: ref(null) } as Inputs['agentStore'],
          settingsTab: ref('general') as Inputs['settingsTab'],
          drawerTab: ref('open'),
          openSettings() {},
          runtime: () => bridge as unknown as ReturnType<Inputs['runtime']>,
          resolveMessageLink: vi.fn() as Inputs['resolveMessageLink'],
          say: vi.fn(),
        })
        return surface
      })!
      const restoring = mounted[0]!()
      if (held) {
        // Its server hasn't answered: the conversation is on screen as this app recorded it.
        await vi.waitFor(() => expect(store.get(id)?.meta?.liveness.state).toBe('disconnected'))
        expect(shown.activeId.value).toBe(id)
        expect(timesShown(store.get(id))).toBe(1)
      }
      await new Promise<void>((resolve) => setImmediate(resolve))
      if (owner === 'navigated-away') {
        gestures.dispatchEvent(new Event('click'))
        shown.place.value = 'sessions'
      }
      if (owner === 'departed') {
        sink.alive = false
        await app.closeSessionsForOwner(sink.ownerId, 'it-comes-back')
      }
      reply.release()
      await restoring
      if (retries) {
        expect(store.isLive(id)).toBe(false)
        const listing = await app.listConversations()
        if ('refused' in listing) throw new Error(listing.refused)
        const record = store.get(id)!
        const state = listing.resumable.find((one) => one.sessionId === id)?.state
        const facts = scope.run(() => {
          const props = {
            record,
            listedState: state,
            draft: 'A message for later.',
            handing: createAttachmentBook().handing(draftKey(id)),
          }
          const control = computed(() => record.control)
          const panel = computed(() => sessionPanel(control.value))
          const agent = usePaneAgentState(props, control, panel)
          const header = useHeaderStanding({
            get session() {
              return record.meta
            },
            get facets() {
              return agent.agentFacets.value
            },
          })
          const composer = useComposerFacts(
            props,
            control,
            panel,
            agent.agentState,
            computed(() => false),
            agent.who,
          )
          return { header, composer }
        })!
        expect(record.meta?.liveness.state).toBe('disconnected')
        expect.soft(facts.header.said.value.text).toBe('Disconnected')
        expect.soft(facts.composer.composerState.value).toBe('busy')
        expect(facts.composer.canTakeAMessage.value).toBe(false)
        f.nextLink()
        holdAttached = owner === 'retry-navigated-away'
        const retrying = app.recheckDisconnectedServers()
        if (holdAttached) {
          await attached.promise
          shown.place.value = 'sessions'
          store.forget(id)
          acceptAttached.release()
        }
        await retrying
        await vi.waitFor(() => expect(store.isLive(id)).toBe(true))
        expect(livenessMessages).toContainEqual(expect.objectContaining({ serverReattached: true }))
      }
      if (owner === 'departed') {
        await vi.waitFor(async () =>
          expect((await app.look(id, other, true)).handover).toBe('attached'),
        )
        expect(store.isLive(id)).toBe(false)
      } else if (owner === 'navigated-away' || owner === 'retry-navigated-away') {
        // As with ordinary navigation, the window keeps its live conversation off screen.
        await vi.waitFor(() => expect(store.isLive(id)).toBe(true))
        expect(shown.place.value).toBe('sessions')
        expect((await app.look(id, other, true)).handover).toBe('recorded')
        expect((await app.look(id, sink, true)).handover).toBe('attached')
      } else {
        expect(shown.activeId.value).toBe(id)
        await vi.waitFor(() => expect(store.isLive(id)).toBe(owner !== 'another-window'))
        expect(timesShown(store.get(id))).toBe(1)
      }
      expect(app.unclaimedSessions().some((one) => one.sessionId === id)).toBe(false)
      f.expectOriginalTurn(id)
      expect(sentAgain).not.toHaveBeenCalled()
      let controlling = owner === 'departed' || owner === 'another-window' ? other : sink
      if (owner === 'handed-back') {
        await store.release(id)
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(store.isLive(id)).toBe(false)
        expect((await app.look(id, other, true)).handover).toBe('attached')
        controlling = other
      }
      if (owner === 'navigated-away' || owner === 'retry-navigated-away') {
        shown.showConversation(id, shown.view())
        expect(shown.surface.value).toBe('conversation')
        sink.alive = false
        // Ordinary window close, while the provider's original turn still runs.
        await app.closeSessionsForOwner(sink.ownerId)
        expect((await app.look(id, other, true)).handover).toBe('attached')
        controlling = other
      }
      expect(interrupted).not.toHaveBeenCalled()
      expect(sentAgain).not.toHaveBeenCalled()
      f.expectOriginalTurn(id)
      await expect(
        executeRuntimeCommand(app, controlling, { kind: 'interrupt', sessionId: id }),
      ).resolves.toBeUndefined()
    } finally {
      reply.release()
      acceptAttached.release()
      scope.stop()
      await app.recordOpenForQuit()
      await app.closeAll()
      await providerHandle.close()
      f.close()
      await f.world.cleanUp()
    }
  },
)
