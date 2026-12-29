import { PluginActionSchema } from '../../shared/plugin-settings'
import {
  PLUGIN_UNAVAILABLE_REASONS,
  PluginStartupDiagnosticSchema,
} from '../../shared/plugin-settings'
import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { PluginSupervisorError } from './supervisor/protocol'
import { managedPluginFailure } from '@brobot2/runtime/plugin-failure'
import { displayedDetailsHash } from './mutation-disclosure'
import { PluginListError } from './catalogue/list-error'
import type { Transcribed } from './lifecycle/dictation'
import type { SpeakingPlugin, Spoken } from './lifecycle/speaking'
import type { SpeechPlugins } from './lifecycle/speech'
import type { SpeakingAgent, SpeakingPhase } from '../../shared/speaking'
import {
  openPluginConfigurationView,
  type PluginConfigurationView,
  type PluginUiHostOptions,
} from './ui/host'
import { exact, plain, boundedJson, PLUGIN_UI_UNAVAILABLE } from '../../shared/plugin-ui'
import {
  PLUGIN_SETTINGS_CHANNEL,
  PLUGIN_SCREEN_CLOSED,
  PLUGIN_STATES,
  pluginMutationAllowed,
  PluginMutationReviewSchema,
  PluginReviewProgressSchema,
  type PluginReviewTransfer,
  PluginDisplayedConsentSchema,
  PLUGIN_REVIEW_INVALIDATED,
  PLUGIN_REVIEW_PROGRESS,
  type PluginMutationReview,
  type PluginMutationFailure,
  type PluginMutationConsent,
  type PluginMutationBlocked,
  pluginRemovalOutcome,
  type PluginRemovalOutcome,
  type PluginCard,
  type PluginScreenBounds,
  type PluginSettingsReply,
} from '../../shared/plugin-settings'

/** What speaking needs to know of the plugins, beside the controller below. */
export { SpeakingAgentShape } from './lifecycle/speaking'
export type { SpeakingPlugin, SpeechPlugins }

function settingsFailureDetail(error: unknown): {
  detail: string
  stack: string
  codes: string[]
} {
  const codes: string[] = []
  const seen = new Set<unknown>()
  for (
    let one: unknown = error, depth = 0;
    depth < 8 && one && typeof one === 'object' && !seen.has(one);
    depth++
  ) {
    seen.add(one)
    const code = (one as { code?: unknown }).code
    if (typeof code === 'string' || typeof code === 'number') codes.push(String(code))
    one = (one as { cause?: unknown }).cause
  }
  return {
    detail: error instanceof Error ? error.message : inspect(error),
    stack: inspect(error, { depth: 8, breakLength: Infinity }).slice(0, 32 * 1024),
    codes,
  }
}
export interface PluginSettingsController {
  features?(): readonly string[]
  mutationStatus?(): PluginMutationBlocked | null
  mutationRequired?(): boolean
  prepareMutation?(action: 'install' | 'update', id: string): Promise<PluginMutationConsent>
  reviewMutation?(
    action: 'install' | 'update',
    id: string,
    transfer?: PluginReviewTransfer,
  ): Promise<PluginMutationReview>
  cancelPreparations?(): void
  onReviewInvalidated?(listener: () => void): () => void
  available?(): boolean
  ready?(): Promise<boolean>
  catalogue(refresh?: boolean): Promise<PluginCard[]>
  refreshFailed?(): boolean
  refreshCatalogue?(digest: string, source?: { bytes: Uint8Array }): Promise<void>
  update?(id: string, consent?: PluginMutationConsent): Promise<void>
  /** Installs or removes nothing. */
  retry?(id: string): Promise<PluginCard[]>
  action?(id: string, actionId: string): Promise<void>
  install(id: string, consent?: PluginMutationConsent): Promise<void>
  uninstall(id: string): Promise<PluginRemovalOutcome | void>
  screen(id: string): Promise<PluginUiHostOptions>
  /** Absent where the plugin host is an older one that does not know dictation. */
  dictationPlugins?(): Promise<SpeechPlugins>
  /** Has a plugin write the text of the recording `file` beside it. */
  transcribe?(id: string, file: string, signal: AbortSignal): Promise<Transcribed>
  /** Tells of each plugin this app installed or updated. */
  onInstalled?(listener: () => void): void
  /** Those already `met` aren't asked whether agents speak there. Absent where the plugin host is older. */
  speakingPlugins?(met: readonly string[]): Promise<SpeechPlugins<SpeakingPlugin>>
  /** Has a plugin read the text in `file` aloud, until it is over or `signal` ends it. */
  speak?(
    id: string,
    file: string,
    agent: SpeakingAgent,
    signal: AbortSignal,
    phase: (now: SpeakingPhase) => void,
  ): Promise<Spoken>
}
/** " after N ms, last <event>" for a plugin view's load, or "" when there is none. */
function loadNote(value: unknown): string {
  const load = (value as { load?: { ms?: unknown; lastEvent?: unknown } } | null)?.load
  return typeof load?.ms === 'number' && typeof load.lastEvent === 'string'
    ? ` after ${load.ms} ms, last ${load.lastEvent}`
    : ''
}
// The step and code (or the name) as short words, never the message, which may name a path.
function errorCode(error: unknown): string {
  const { step, code, name } = (error ?? {}) as { step?: unknown; code?: unknown; name?: unknown }
  const word = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)
  return [step, code].filter(word).join(' ') || (word(name) ? String(name) : 'other')
}
export function registerPluginSettings(
  ipc: Pick<IpcMain, 'handle'>,
  ownerOf: (event: IpcMainInvokeEvent) => BrowserWindow | null,
  controller?: PluginSettingsController,
): void {
  const windows = new WeakMap<
    BrowserWindow,
    {
      generation: number
      screen?: PluginConfigurationView
      reviews: Map<string, { reviewId: string; review: PluginMutationReview }>
      pending?: { requestId: string; id: string; abort: AbortController }
      /** The screen being opened, so closing it can end a load that has not finished. */
      opening?: AbortController
    }
  >()
  const liveWindows = new Set<BrowserWindow>()
  controller?.onReviewInvalidated?.(() => {
    for (const owner of liveWindows) {
      const state = windows.get(owner)
      if (state?.reviews.size) {
        state.reviews.clear()
        if (!owner.isDestroyed()) owner.webContents.send(PLUGIN_REVIEW_INVALIDATED)
      }
    }
  })
  async function close(owner: BrowserWindow, preservingReview = false) {
    const state = windows.get(owner)
    if (!state) return 0
    const generation = ++state.generation
    state.pending?.abort.abort()
    state.pending = undefined
    state.opening?.abort()
    state.opening = undefined
    if (!preservingReview) {
      state.reviews.clear()
      controller?.cancelPreparations?.()
    }
    const previous = state.screen
    await previous?.close()
    if (state.screen === previous) state.screen = undefined
    return generation
  }
  // Null when invalid or smaller than 200x150 after clipping.
  function rectangle(value: unknown, owner: BrowserWindow): PluginScreenBounds | null {
    if (!plain(value) || !exact(value, ['x', 'y', 'width', 'height'])) return null
    const { x, y, width, height } = value
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      Number(width) < 0 ||
      Number(height) < 0
    )
      return null
    const content = owner.getContentBounds()
    const left = Math.max(0, Number(x)),
      top = Math.max(0, Number(y))
    const shown = {
      x: left,
      y: top,
      width: Math.min(content.width, Number(x) + Number(width)) - left,
      height: Math.min(content.height, Number(y) + Number(height)) - top,
    }
    return shown.width >= 200 && shown.height >= 150 ? shown : null
  }
  /** Why a plugin screen was not opened, with the asked and the window's sizes as numbers. */
  function screenRefused(why: string, value: unknown, owner: BrowserWindow): void {
    const asked = plain(value)
      ? (['x', 'y', 'width', 'height'] as const)
          .map((key) => (Number.isFinite(Number(value[key])) ? Number(value[key]) : 'none'))
          .join(' ')
      : 'none'
    const content = owner.isDestroyed() ? null : owner.getContentBounds()
    console.warn(
      `[plugins] plugin-screen-refused ${why} asked ${asked} window ${content ? `${content.width} ${content.height}` : 'none'}`,
    )
  }
  async function catalogue(load = () => controller!.catalogue()): Promise<PluginCard[]> {
    const cards = await load()
    if (
      !Array.isArray(cards) ||
      cards.length > 200 ||
      boundedJson(cards, 256 * 1024) === null ||
      new Set(cards.map((card) => card.id)).size !== cards.length ||
      !cards.every(
        (card) =>
          plain(card) &&
          ['id', 'name', 'state', 'installed'].every((key) => Object.hasOwn(card, key)) &&
          Object.keys(card).every((key) =>
            [
              'id',
              'name',
              'description',
              'kinds',
              'state',
              'installed',
              'priorityClamped',
              'toolsUnavailable',
              'toolsPending',
              'toolsCause',
              'action',
              'installedVersion',
              'updateVersion',
              'updatesUnavailable',
              'uninstallDeletesData',
              'uninstallNote',
              'preparationRequired',
              'mutationBlocked',
              'unavailableReason',
              'startupDiagnostic',
            ].includes(key),
          ) &&
          (card.kinds === undefined ||
            (Array.isArray(card.kinds) && card.kinds.every((one) => typeof one === 'string'))) &&
          (card.unavailableReason === undefined ||
            (card.state === 'Unavailable' &&
              PLUGIN_UNAVAILABLE_REASONS.includes(card.unavailableReason))) &&
          (card.startupDiagnostic === undefined ||
            (card.state === 'Unavailable' &&
              PluginStartupDiagnosticSchema.safeParse(card.startupDiagnostic).success)) &&
          (card.toolsUnavailable === undefined ||
            (card.state === 'Running' && card.toolsUnavailable === true)) &&
          (card.toolsPending === undefined ||
            (card.state === 'Running' &&
              typeof card.toolsPending === 'string' &&
              /^[a-z][a-z0-9-]{0,63}$/.test(card.toolsPending))) &&
          (card.toolsCause === undefined ||
            ((card.toolsUnavailable === true ||
              card.toolsPending ||
              card.state === 'Unavailable') &&
              typeof card.toolsCause === 'string' &&
              /^[a-z][a-z0-9-]{0,63}(?:: [a-z][a-z0-9-]{0,63})?$/.test(card.toolsCause))) &&
          (card.action === undefined ||
            (PluginActionSchema.safeParse(card.action).success &&
              card.installed === true &&
              (card.toolsUnavailable === true || card.state === 'Unavailable'))) &&
          (card.priorityClamped === undefined ||
            typeof card.priorityClamped === 'boolean' ||
            card.priorityClamped === null) &&
          [card.installedVersion, card.updateVersion].every(
            (version) =>
              version === undefined ||
              (typeof version === 'string' &&
                version.length > 0 &&
                version.length <= 80 &&
                !/[\r\n\0]/.test(version)),
          ) &&
          (card.updatesUnavailable === undefined ||
            (card.updatesUnavailable === true &&
              card.installed === true &&
              card.updateVersion === undefined)) &&
          (card.updateVersion === undefined ||
            (card.installed === true && card.installedVersion !== undefined)) &&
          (card.uninstallDeletesData === undefined ||
            typeof card.uninstallDeletesData === 'boolean') &&
          (card.uninstallNote === undefined ||
            PluginActionSchema.shape.note.safeParse(card.uninstallNote).success) &&
          (card.preparationRequired === undefined || card.preparationRequired === true) &&
          (card.mutationBlocked === undefined ||
            ['source-mismatch', 'owner-incompatible'].includes(card.mutationBlocked)) &&
          /^[a-z][a-z0-9-]{0,63}$/.test(card.id) &&
          typeof card.name === 'string' &&
          card.name.length > 0 &&
          card.name.length <= 128 &&
          (typeof card.installed === 'boolean' || card.installed === null) &&
          PLUGIN_STATES.includes(card.state) &&
          (card.state === 'Unavailable' || card.installed === (card.state !== 'Available')),
      )
    )
      throw new Error(PLUGIN_UI_UNAVAILABLE)
    return cards.map((card) => ({ ...card }))
  }
  /** The answer to a change that is done. A list that can't be read now is left out of it. */
  async function done(
    change: string,
    removal?: PluginRemovalOutcome,
  ): Promise<PluginSettingsReply> {
    const cards = await catalogue().catch((error: unknown) => {
      console.warn(`[plugins] ${change} is done, but reading the plugin list failed`, error)
      return undefined
    })
    return { ok: true, ...(cards ? { cards } : {}), ...(removal ? { removal } : {}) }
  }
  ipc.handle(
    PLUGIN_SETTINGS_CHANNEL,
    async (event, input: unknown, ...extra): Promise<PluginSettingsReply> => {
      const refused: PluginSettingsReply = { ok: false, error: PLUGIN_UI_UNAVAILABLE }
      const owner = ownerOf(event)
      if (
        !owner ||
        owner.isDestroyed() ||
        owner.webContents !== event.sender ||
        event.senderFrame !== event.sender.mainFrame ||
        extra.length ||
        !plain(input)
      )
        return refused
      if (!windows.has(owner)) {
        windows.set(owner, { generation: 0, reviews: new Map() })
        liveWindows.add(owner)
        owner.once('closed', () => {
          liveWindows.delete(owner)
          void close(owner).catch(() => {})
        })
        owner.webContents.on('destroyed', () => {
          void close(owner).catch(() => {})
        })
        owner.webContents.on('render-process-gone', () => {
          void close(owner).catch(() => {})
        })
        owner.webContents.on('did-navigate', () => {
          void close(owner).catch(() => {})
        })
      }
      const state = windows.get(owner)!
      let created: PluginConfigurationView | undefined
      let mutationContext = false
      let preparing: typeof state.pending
      let preparationGeneration = state.generation
      try {
        if (input.kind === 'cancel-prepare' && exact(input, ['kind', 'id', 'requestId'])) {
          const pending = state.pending
          if (pending && pending.requestId === input.requestId && pending.id === input.id) {
            pending.abort.abort()
            state.pending = undefined
            state.generation++
          }
          return { ok: true }
        }
        if (input.kind === 'close' && exact(input, ['kind'])) {
          await close(owner)
          return { ok: true }
        }
        if (input.kind === 'bounds' && exact(input, ['kind', 'bounds']) && state.screen) {
          const shown = rectangle(input.bounds, owner)
          if (!shown) return refused
          state.screen.view.setBounds(shown)
          return { ok: true }
        }
        // Answered without waiting for the plugin service to attach, so Settings keeps
        // its Plugins tab while it does.
        if (input.kind === 'availability' && exact(input, ['kind']))
          return { ok: true, available: Boolean(controller && (controller.available?.() ?? true)) }
        if (input.kind === 'status' && exact(input, ['kind'])) {
          if (!controller || !(controller.available?.() ?? true)) return refused
          return { ok: true, cards: await catalogue(() => controller.catalogue(false)) }
        }
        if (input.kind === 'list' && exact(input, ['kind'])) {
          state.reviews.clear()
          controller?.cancelPreparations?.()
          if (!controller || !(controller.available?.() ?? true))
            return { ok: false, listState: 'fetch-error' }
          try {
            const cards = await catalogue(() => controller.catalogue(true))
            return {
              ok: true,
              cards,
              listState: cards.length ? 'ready' : 'empty',
              ...(controller.refreshFailed?.() ? { refreshFailed: true } : {}),
            }
          } catch (error) {
            return {
              ok: false,
              listState: error instanceof PluginListError ? error.state : 'fetch-error',
              ...(error instanceof PluginListError && error.reason ? { reason: error.reason } : {}),
            }
          }
        }
        if (!controller || !(controller.available?.() ?? true)) return refused
        if (
          !['install', 'update', 'uninstall', 'configure', 'retry', 'action', 'prepare'].includes(
            String(input.kind),
          ) ||
          typeof input.id !== 'string' ||
          !/^[a-z][a-z0-9-]{0,63}$/.test(input.id)
        )
          return refused
        if (
          !exact(
            input,
            input.kind === 'configure'
              ? ['kind', 'id', 'screenId', 'bounds']
              : input.kind === 'action'
                ? ['kind', 'id', 'actionId']
                : input.kind === 'prepare'
                  ? Object.hasOwn(input, 'requestId')
                    ? ['kind', 'id', 'action', 'requestId']
                    : ['kind', 'id', 'action']
                  : Object.hasOwn(input, 'consent') &&
                      ['install', 'update'].includes(String(input.kind))
                    ? ['kind', 'id', 'consent']
                    : ['kind', 'id'],
          )
        )
          return refused
        if (input.kind === 'prepare') {
          const requestId = Object.hasOwn(input, 'requestId') ? input.requestId : randomUUID()
          if (
            typeof requestId !== 'string' ||
            !PluginReviewProgressSchema.shape.requestId.safeParse(requestId).success ||
            !['install', 'update'].includes(String(input.action))
          )
            return refused
          const closing = close(owner)
          preparing = { requestId, id: input.id, abort: new AbortController() }
          preparationGeneration = state.generation
          state.pending = preparing
          await closing
          if (state.pending !== preparing || preparing.abort.signal.aborted) return refused
        }
        if (input.kind === 'configure') {
          if (state.reviews.size) await close(owner)
          if (!rectangle(input.bounds, owner)) {
            screenRefused('bounds', input.bounds, owner)
            return refused
          }
          if (typeof input.screenId !== 'string' || !/^[a-f0-9-]{36}$/.test(input.screenId))
            return refused
        }
        if (input.kind === 'action') {
          if (!controller.action || typeof input.actionId !== 'string') return refused
          state.reviews.clear()
          controller.cancelPreparations?.()
          await close(owner)
          await controller.action(input.id, input.actionId)
          return await done(`action on ${input.id}`)
        }
        if (input.kind === 'retry') {
          state.reviews.clear()
          controller.cancelPreparations?.()
          const id = input.id
          const cards = await catalogue(() =>
            controller.retry ? controller.retry(id) : controller.catalogue(),
          )
          return cards.some((card) => card.id === id) ? { ok: true, cards } : refused
        }
        if (input.kind === 'uninstall') {
          let removing: Promise<PluginRemovalOutcome | void>
          try {
            removing = controller.uninstall(input.id)
          } catch {
            removing = Promise.reject(new Error(PLUGIN_UI_UNAVAILABLE))
          }
          const closing = close(owner) // Invalidates the generation synchronously; neither failure skips the other.
          const [removed, closed] = await Promise.allSettled([removing, closing])
          // Only the removal decides the answer. A page that fails to close is only logged.
          if (closed.status === 'rejected')
            console.warn(
              `[plugins] uninstall of ${input.id}: a plugin page did not close`,
              closed.reason,
            )
          if (removed.status !== 'fulfilled') return refused
          const removal =
            removed.value === undefined ? undefined : pluginRemovalOutcome(removed.value)
          if (removal === null) return refused
          return await done(`uninstall of ${input.id}`, removal)
        }
        const admittedGeneration = state.generation
        const card = (await catalogue()).find((card) => card.id === input.id)
        if (!card) return refused
        mutationContext =
          card.preparationRequired === true &&
          ['prepare', 'install', 'update'].includes(String(input.kind))
        if (input.kind === 'prepare') {
          if (!mutationContext || !['install', 'update'].includes(String(input.action)))
            return refused
          if (card.mutationBlocked)
            throw new PluginSupervisorError(
              card.mutationBlocked === 'source-mismatch' ? 'source-mismatch' : 'incompatible',
            )
          const action = input.action as 'install' | 'update'
          if (
            !controller.reviewMutation ||
            !pluginMutationAllowed({ ...card, preparationRequired: undefined }, action)
          )
            throw new PluginSupervisorError('policy-refused')
          const generation = preparationGeneration
          const pending = preparing!
          const requestId = pending.requestId
          if (
            state.pending !== pending ||
            generation !== state.generation ||
            pending.abort.signal.aborted
          )
            return refused
          let result: PluginMutationReview
          try {
            result = await controller.reviewMutation(action, card.id, {
              requestId,
              signal: pending.abort.signal,
              onProgress(progress) {
                if (
                  state.pending !== pending ||
                  generation !== state.generation ||
                  owner.isDestroyed()
                )
                  return
                if (progress.requestId === requestId && progress.id === card.id)
                  owner.webContents.send(PLUGIN_REVIEW_PROGRESS, progress)
              },
            })
          } finally {
            if (state.pending === pending) state.pending = undefined
          }
          const parsed = PluginMutationReviewSchema.safeParse(result)
          if (!parsed.success || generation !== state.generation || owner.isDestroyed()) {
            if (generation === state.generation && !owner.isDestroyed())
              controller.cancelPreparations?.()
            throw new PluginSupervisorError('policy-refused')
          }
          const { consent, ...display } = parsed.data
          if (
            parsed.data.id !== card.id ||
            parsed.data.action !== action ||
            boundedJson(parsed.data, 64 * 1024) === null ||
            displayedDetailsHash(display) !== consent.displayedDetailsHash
          ) {
            controller.cancelPreparations?.()
            throw new PluginSupervisorError('policy-refused')
          }
          const reviewId = randomUUID()
          state.reviews.set(card.id, { reviewId, review: parsed.data })
          return {
            ok: true,
            review: {
              ...display,
              consent: {
                reviewId,
                displayedDetailsHash: consent.displayedDetailsHash,
              },
            },
          }
        }
        if (input.kind === 'install' || input.kind === 'update') {
          if (mutationContext) {
            const held = state.reviews.get(card.id)
            state.reviews.delete(card.id)
            if (card.mutationBlocked)
              throw new PluginSupervisorError(
                card.mutationBlocked === 'source-mismatch' ? 'source-mismatch' : 'incompatible',
              )
            const parsed = PluginDisplayedConsentSchema.safeParse(input.consent)
            if (
              !held ||
              !parsed.success ||
              held.review.action !== input.kind ||
              held.reviewId !== parsed.data.reviewId ||
              held.review.consent.displayedDetailsHash !== parsed.data.displayedDetailsHash ||
              displayedDetailsHash(
                (({ consent, ...display }) => {
                  void consent
                  return display
                })(held.review),
              ) !== parsed.data.displayedDetailsHash ||
              !pluginMutationAllowed(card, input.kind, held.review)
            ) {
              if (held) controller.cancelPreparations?.()
              throw new PluginSupervisorError('policy-refused')
            }
            await close(owner, true)
            if (owner.isDestroyed()) throw new PluginSupervisorError('policy-refused')
            if (input.kind === 'update') {
              if (!controller.update) throw new PluginSupervisorError('incompatible')
              await controller.update(card.id, held.review.consent)
            } else await controller.install(card.id, held.review.consent)
            return await done(`${input.kind} of ${card.id}`)
          }
          if (Object.hasOwn(input, 'consent')) return refused
        }
        if (
          input.kind === 'configure' &&
          (admittedGeneration !== state.generation || owner.isDestroyed())
        )
          return refused
        if (input.kind === 'install') {
          if (!pluginMutationAllowed(card, 'install')) return refused
          await controller.install(card.id)
        } else if (input.kind === 'update') {
          if (!pluginMutationAllowed(card, 'update') || !controller.update) return refused
          await close(owner)
          await controller.update(card.id)
        } else {
          if (!card.installed || card.state === 'Unavailable') {
            screenRefused(`card-${card.state.toLowerCase()}`, input.bounds, owner)
            return refused
          }
          const generation = await close(owner)
          if (generation !== state.generation) return refused
          let source: PluginUiHostOptions
          try {
            source = await controller.screen(card.id)
          } catch (error) {
            screenRefused(`source ${errorCode(error)}`, input.bounds, owner)
            throw error
          }
          if (
            generation !== state.generation ||
            owner.isDestroyed() ||
            source.binding.pluginId !== card.id
          )
            return refused
          const ownership: { screen?: PluginConfigurationView } = {}
          const opening = new AbortController()
          state.opening = opening
          const screen = await openPluginConfigurationView({
            ...source,
            signal: opening.signal,
            current: (binding) =>
              generation === state.generation && !owner.isDestroyed() && source.current(binding),
            detached: () => {
              if (ownership.screen && !owner.isDestroyed())
                owner.contentView.removeChildView(ownership.screen.view)
              source.detached?.()
            },
          })
            .catch((error: unknown) => {
              screenRefused(`view ${errorCode(error)}${loadNote(error)}`, input.bounds, owner)
              throw error
            })
            .finally(() => {
              if (state.opening === opening) state.opening = undefined
            })
          console.warn(`[plugins] plugin-screen-opened${loadNote(screen)}`)
          ownership.screen = screen
          created = screen
          if (generation !== state.generation || owner.isDestroyed()) {
            await screen.close()
            return refused
          }
          state.screen = screen
          const shown = rectangle(input.bounds, owner)
          if (!shown) {
            screenRefused('bounds-after-open', input.bounds, owner)
            await screen.close()
            return refused
          }
          screen.view.setBounds(shown)
          owner.contentView.addChildView(screen.view)
          screen.view.webContents.once('destroyed', () => {
            if (state.screen === screen) {
              state.screen = undefined
              if (!owner.isDestroyed()) owner.webContents.send(PLUGIN_SCREEN_CLOSED, input.screenId)
            }
          })
          return { ok: true }
        }
        return await done(`${input.kind} of ${card.id}`)
      } catch (error) {
        await created?.close().catch(() => {})
        const classified = managedPluginFailure(error, 'plugin-settings')
        const failure = {
          ...refused,
          ...settingsFailureDetail(error),
          stage: classified.pluginStage,
          cause: classified.pluginCause,
        }
        console.error('[plugins] settings-request-failed', failure.stack)
        if (mutationContext) {
          const code = error instanceof PluginSupervisorError ? error.code : 'unavailable'
          const mutationFailure: PluginMutationFailure =
            code === 'incompatible'
              ? 'owner-incompatible'
              : [
                    'policy-refused',
                    'source-mismatch',
                    'network',
                    'download-stalled',
                    'package-invalid',
                  ].includes(code)
                ? (code as PluginMutationFailure)
                : 'unavailable'
          return { ...failure, mutationFailure }
        }
        return failure
      } finally {
        if (preparing && state.pending === preparing) state.pending = undefined
      }
    },
  )
}
