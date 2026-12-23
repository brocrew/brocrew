import type { Provider } from '@brobot2/shared'
import type { ClientApi } from '../../../shared/client-api'
import type { ClientComposerApi } from '../../../shared/client-composer-api'
import type { LocalZone } from '../../../shared/local-time'
import type {
  ProviderModelReadInput,
  ResolveProviderLaunchInput,
} from '../../../shared/provider-launch'
import {
  PHONE_LINK_HEADER,
  type PhoneCommand,
  type PhoneNotice,
  type PhoneThemeCommand,
} from '../../../shared/phone-commands'
import type { ThemeReading, ThemeRefused } from '../../../shared/theme-library'
import type {
  CreateSessionInput,
  DroppedPathVerdict,
  ProvidersChangedMessage,
  RuntimeChangeMessage,
  RuntimeCommandResult,
  RuntimeEventMessage,
  RuntimeStatesMessage,
  SessionLivenessMessage,
} from '../../../shared/runtime-ipc'
import { CLIENT_PROVIDERS } from './injection'
import type { InjectionKey } from 'vue'

const zoneHeard = new Set<(zone: LocalZone) => void>()

/**
 * The Mac's zone for `keepTheMacZone`, as the desktop's bridge offers it. Nothing is heard before
 * the first link; each link opens with the zone and every move follows on it.
 */
export const phoneZone: Pick<Window['api'], 'localZone' | 'onLocalZone'> = {
  localZone: async () => null,
  onLocalZone(listener) {
    zoneHeard.add(listener)
    return () => void zoneHeard.delete(listener)
  },
}

export function phoneClient() {
  const events = new Set<(message: RuntimeEventMessage) => void>()
  const liveness = new Set<(message: SessionLivenessMessage) => void>()
  const providersChanged = new Set<(message: ProvidersChangedMessage) => void>()
  let link = ''
  // Three beats of the last link's listener; before any link, three of its default 4 s beat.
  let silentFor = 12_000
  const post = (path: string, body: unknown) =>
    fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [PHONE_LINK_HEADER]: link },
      body: JSON.stringify(body),
    })
  async function command<K extends PhoneCommand['kind']>(
    input: Extract<PhoneCommand, { kind: K }>,
  ): Promise<RuntimeCommandResult<K>> {
    const reply = await post('/api/command', input)
    if (!reply.ok) {
      if (reply.status === 409) throw new Error((await reply.json()).error)
      throw new Error('Connection lost.')
    }
    return (await reply.json()).value
  }
  async function readTheme(): Promise<ThemeReading | ThemeRefused> {
    const reply = await post('/api/command', { kind: 'theme' } satisfies PhoneThemeCommand)
    if (!reply.ok) throw new Error('Connection lost.')
    return (await reply.json()).value
  }
  /** A theme file, loaded through this link: CSS pictures carry no headers, so the link is named. */
  function themeFileUrl(id: string, path: string, version?: string): string {
    const file = path.split('/').map(encodeURIComponent).join('/')
    const query = new URLSearchParams({ ...(version ? { v: version } : {}), link })
    return `/theme/${encodeURIComponent(id)}/${file}?${query}`
  }
  async function handFile(file: Blob, name: string, cwd = ''): Promise<DroppedPathVerdict[]> {
    const query = new URLSearchParams({ name, cwd })
    const answer = await fetch(`/api/attachment?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
    if (!answer.ok) throw new Error('Could not attach the file.')
    return answer.json()
  }
  const composer: ClientComposerApi = {
    async chooseAttachment(input) {
      const picker = document.createElement('input')
      picker.type = 'file'
      picker.hidden = true
      // A detached picker can be collected while the browser is waiting for a selection.
      document.body.append(picker)
      const file = await new Promise<File | undefined>((resolve) => {
        picker.onchange = () => resolve(picker.files?.[0])
        picker.oncancel = () => resolve(undefined)
        picker.click()
      }).finally(() => picker.remove())
      if (!file) return null
      return (await handFile(file, file.name, input?.cwd))[0] ?? null
    },
    pathForDroppedFile: () => '',
    async handDroppedPaths(input) {
      const verdicts: DroppedPathVerdict[] = []
      for (const file of input.files ?? []) {
        verdicts.push(
          ...(await handFile(new Blob([Uint8Array.from(file.bytes)]), file.name, input.cwd)),
        )
      }
      return verdicts
    },
    pasteImage: async () => ({ refusal: 'Choose a file to attach.' }),
    voice: {
      supported: false,
      start: async () => ({ ok: false, error: 'unavailable' }),
      stop: async () => {},
      cancel: async () => {},
      openSettings: async () => {},
      onState: () => () => {},
    },
  }
  const client = {
    composer,
    screen: {
      capabilities: () => command<'capabilities'>({ kind: 'capabilities' }),
      readConversationIdentities: (input) =>
        command<'readConversationIdentities'>({ kind: 'readConversationIdentities', ...input }),
    } satisfies Pick<ClientApi['screen'], 'capabilities' | 'readConversationIdentities'>,
    providerCatalogue: () => command<'providerCatalogue'>({ kind: 'providerCatalogue' }),
    providerConnections: () => command<'providerConnections'>({ kind: 'providerConnections' }),
    providerLaunchChoices: (input: ProviderModelReadInput) =>
      command<'providerLaunchChoices'>({ kind: 'providerLaunchChoices', ...input }),
    resolveProviderLaunch: (input: ResolveProviderLaunchInput) =>
      command<'resolveProviderLaunch'>({ kind: 'resolveProviderLaunch', ...input }),
    addHandAddedModel: (input: { provider: Provider; model: string }) =>
      command<'addHandAddedModel'>({ kind: 'addHandAddedModel', ...input }),
    deleteHandAddedModel: (input: { provider: Provider; model: string }) =>
      command<'deleteHandAddedModel'>({ kind: 'deleteHandAddedModel', ...input }),
    onProvidersChanged(listener: (message: ProvidersChangedMessage) => void) {
      providersChanged.add(listener)
      return () => void providersChanged.delete(listener)
    },
    connectionKinds: (provider: Provider) =>
      command<'connectionKinds'>({ kind: 'connectionKinds', provider }),
    connectionViews: (provider?: Provider) =>
      command<'connectionViews'>({ kind: 'connectionViews', provider }),
    agents: {
      agentIdentities: () => command<'agentIdentities'>({ kind: 'agentIdentities' }),
      setDefaultApprovalMode: (input) =>
        command<'setDefaultApprovalMode'>({ kind: 'setDefaultApprovalMode', ...input }),
    } satisfies Pick<ClientApi['agents'], 'agentIdentities' | 'setDefaultApprovalMode'>,
    sessions: {
      personsQueue: () => command<'personsQueue'>({ kind: 'personsQueue' }),
      listConversations: () => command<'listConversations'>({ kind: 'listConversations' }),
      listRecentConversations: () =>
        command<'listRecentConversations'>({ kind: 'listRecentConversations' }),
      whatEachConversationIsWaitingOn: () =>
        command<'whatEachConversationIsWaitingOn'>({ kind: 'whatEachConversationIsWaitingOn' }),
      listStarredConversations: () =>
        command<'listStarredConversations'>({ kind: 'listStarredConversations' }),
      processMemory: () => command<'processMemory'>({ kind: 'processMemory' }),
      currentEpoch: () => command<'currentEpoch'>({ kind: 'currentEpoch' }),
      attachOpen: () => command<'attachOpen'>({ kind: 'attachOpen' }),
      look: (input) => command<'look'>({ kind: 'look', ...input }),
      latestHistory: (input) => command<'latestHistory'>({ kind: 'latestHistory', ...input }),
      earlierHistory: (input) => command<'earlierHistory'>({ kind: 'earlierHistory', ...input }),
      createSession: ((input: CreateSessionInput & { readonly answerARefusal?: true }) =>
        command<'createSession'>({
          kind: 'createSession',
          ...input,
        })) as ClientApi['sessions']['createSession'],
      close: (input) => command<'close'>({ kind: 'close', ...input }),
      startAndSend: (input) => command<'startAndSend'>({ kind: 'startAndSend', ...input }),
      send: (input) => command<'send'>({ kind: 'send', ...input }),
      sendInterrupting: (input) =>
        command<'sendInterrupting'>({ kind: 'sendInterrupting', ...input }),
      queueMessage: (input) => command<'queueMessage'>({ kind: 'queueMessage', ...input }),
      interrupt: (input) => command<'interrupt'>({ kind: 'interrupt', ...input }),
      cancelLaunch: (input) => command<'cancelLaunch'>({ kind: 'cancelLaunch', ...input }),
      onEvent(listener) {
        events.add(listener)
        return () => void events.delete(listener)
      },
      onLiveness(listener) {
        liveness.add(listener)
        return () => void liveness.delete(listener)
      },
      respondUserInput: (input) =>
        command<'respondUserInput'>({ kind: 'respondUserInput', ...input }),
      respondPermission: (input) =>
        command<'respondPermission'>({ kind: 'respondPermission', ...input }),
      decideMoveRequest: (input) =>
        command<'decideMoveRequest'>({ kind: 'decideMoveRequest', ...input }),
      answerAction: (input) => command<'answerAction'>({ kind: 'answerAction', ...input }),
      resolveLink: (target) => command<'resolveLink'>({ kind: 'resolveLink', target }),
    } satisfies Pick<
      ClientApi['sessions'],
      | 'personsQueue'
      | 'listConversations'
      | 'listRecentConversations'
      | 'whatEachConversationIsWaitingOn'
      | 'listStarredConversations'
      | 'processMemory'
      | 'currentEpoch'
      | 'attachOpen'
      | 'look'
      | 'latestHistory'
      | 'earlierHistory'
      | 'createSession'
      | 'close'
      | 'startAndSend'
      | 'send'
      | 'sendInterrupting'
      | 'queueMessage'
      | 'interrupt'
      | 'cancelLaunch'
      | 'onEvent'
      | 'onLiveness'
      | 'respondUserInput'
      | 'respondPermission'
      | 'decideMoveRequest'
      | 'answerAction'
      | 'resolveLink'
    >,
  }
  return {
    client,
    decideMcpServerRequest: (requestId: string, approve: boolean) =>
      command<'decideMcpServerRequest'>({ kind: 'decideMcpServerRequest', requestId, approve }),
    readTheme,
    themeFileUrl,
    async scan(): Promise<boolean> {
      const code = location.hash.slice(1)
      if (code === '') return true
      history.replaceState(null, '', location.pathname)
      return (await post('/api/pair', { scan: code })).ok
    },
    subscribe(handlers: {
      ready(): void
      moved(message: RuntimeChangeMessage): void
      states(message: RuntimeStatesMessage): void
      /** The Mac's theme changed. */
      theme(): void
      isCurrent(): boolean
      closed(): void
    }): WebSocket {
      const url = new URL('/events', location.href)
      url.protocol = 'ws:'
      const socket = new WebSocket(url)
      // Three silent beats mean the Mac is gone; by then the listener has ended this link too.
      // The wait starts before the socket opens, so a connect that stalls is given up as well.
      let silence: ReturnType<typeof setTimeout> | undefined
      const listen = (): void => {
        clearTimeout(silence)
        silence = setTimeout(() => {
          socket.onclose = null
          socket.close()
          handlers.closed()
        }, silentFor)
      }
      listen()
      socket.onmessage = (event) => {
        if (!handlers.isCurrent()) return
        const notice = JSON.parse(event.data) as PhoneNotice
        if (notice.kind === 'link') {
          link = notice.id
          silentFor = 3 * notice.beat
        }
        listen()
        switch (notice.kind) {
          case 'link':
            if (notice.zone) for (const listener of zoneHeard) listener(notice.zone)
            handlers.ready()
            break
          case 'zone':
            for (const listener of zoneHeard) listener(notice.zone)
            break
          case 'change':
            handlers.moved(notice.message)
            break
          case 'providers':
            for (const listener of providersChanged) listener(notice.message)
            break
          case 'states':
            handlers.states(notice.message)
            break
          case 'theme':
            handlers.theme()
            break
          case 'event':
            for (const listener of events) listener(notice.message)
            break
          case 'liveness':
            for (const listener of liveness) listener(notice.message)
            break
        }
      }
      socket.onclose = () => {
        clearTimeout(silence)
        handlers.closed()
      }
      return socket
    },
  }
}

// The same injection as desktop. Only the domains used by the phone entry are provided.
export const PHONE_CLIENT: InjectionKey<ReturnType<typeof phoneClient>['client']> = CLIENT_PROVIDERS
