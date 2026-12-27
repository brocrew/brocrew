import type { Provider } from '@brobot2/shared'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ClientApi } from '../../../shared/client-api'
import type { ClientComposerApi } from '../../../shared/client-composer-api'
import type { LocalZone } from '../../../shared/local-time'
import type {
  ProviderModelReadInput,
  ResolveProviderLaunchInput,
} from '../../../shared/provider-launch'
import {
  PHONE_LINK_HEADER,
  PHONE_PRESS_HEADER,
  PHONE_PRESSES,
  type PhoneAnswer,
  type PhoneCommand,
  type PhoneNotice,
  type PhonePressLost,
  type PhoneThemeCommand,
} from '../../../shared/phone-commands'
import { phoneFileUrl, shownOnThePhoneAs, type PhoneFile } from '../../../shared/phone-files'
import { SHOWN_FAILURE_SAYS, type ShownFailure } from '../lib/shown-files'
import type { ThemeReading, ThemeRefused } from '../../../shared/theme-library'
import type {
  CreateSessionInput,
  DroppedPathVerdict,
  MessagePath,
  OpenMessagePathResult,
  ProvidersChangedMessage,
  RuntimeChangeMessage,
  RuntimeCommandResult,
  RuntimeEventMessage,
  RuntimeStatesMessage,
  SessionLivenessMessage,
} from '../../../shared/runtime-ipc'
import { CLIENT_PROVIDERS } from './injection'
import { shallowReactive, type InjectionKey } from 'vue'

/** Said where the press was made, once the Mac has said it never came. */
const NOT_SENT = 'Not sent. Try again.'
/** Presses that send nothing, so "not sent" would mislead; for a message even say the opposite. */
const SAID_WHEN_LOST: { readonly [kind in PhoneCommand['kind']]?: string } = {
  cancelQueuedMessage: 'Not cancelled. Try again.',
  takeBackAndStop: 'Not stopped. Try again.',
  takeBackWork: 'Not taken back. Try again.',
  closeWork: 'That piece did not close. Try again.',
}
const ASK_AGAIN_MS = 1_000
/** Said when a pasted picture could not be sent to the Mac. */
const NOT_PASTED = 'Choose a file to attach.'
const kindsPressed: ReadonlySet<string> = new Set(PHONE_PRESSES)

/** A message on its way, named so that the page can ask after it even when it was loaded again. */
export interface PhoneMessageOnItsWay {
  readonly press: string
  readonly sessionId: string
  readonly text: string
  readonly attachments: readonly HandedPath[]
}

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
  /** Ends the open link, so the page links again; null while there is none. */
  let endLink: (() => void) | null = null
  let pressCount = 0
  const presses = new Map<string, (answer: PhoneAnswer | PhonePressLost) => void>()
  const messages = shallowReactive(new Map<string, PhoneMessageOnItsWay>())
  // Three beats of the last link's listener; before any link, three of its default 4 s beat.
  let silentFor = 12_000
  /** When the Mac was last heard, or a paused page went on: it heard nothing meanwhile. */
  let heardAt = 0
  /**
   * Opens a file beside this page. In the press itself, with nothing awaited first: a browser may
   * block a page that opens later. The new page is told nothing of this one. Where the Mac missed
   * a beat, nothing opens, since that page would stay blank; answers what to say then.
   */
  function openFile(file: PhoneFile): string | null {
    if (Date.now() - heardAt > silentFor / 2) return 'Connection lost.'
    window.open(phoneFileUrl(file), '_blank', 'noopener')
    return null
  }
  /** Opens a file by its path, or answers why not: a kind no browser shows, or a silent Mac. */
  function openNamed(file: { conversation: string; path: string }): ShownFailure | null {
    if (shownOnThePhoneAs(file.path) === null) return 'on-your-computer'
    return openFile(file) === null ? null : 'silent'
  }
  const post = (path: string, body: unknown, press?: string) =>
    fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [PHONE_LINK_HEADER]: link,
        ...(press === undefined ? {} : { [PHONE_PRESS_HEADER]: press }),
      },
      body: JSON.stringify(body),
    })
  /**
   * A press ends when the Mac's answer is known, never on a guess: until then a message is still
   * being sent, and its box offers no second Send.
   */
  function answerTo<K extends PhoneCommand['kind']>(
    name: string,
    whenLost = NOT_SENT,
  ): Promise<RuntimeCommandResult<K>> {
    return new Promise((resolve, reject) => {
      presses.set(name, (answer) => {
        presses.delete(name)
        messages.delete(name)
        if ('lost' in answer) reject(new Error(whenLost))
        else if ('error' in answer) reject(new Error(answer.error))
        else resolve(answer.value as RuntimeCommandResult<K>)
      })
    })
  }
  function press<K extends PhoneCommand['kind']>(
    input: Extract<PhoneCommand, { kind: K }>,
  ): Promise<RuntimeCommandResult<K>> {
    const madeOn = link
    const name = `${madeOn}/${++pressCount}`
    const answer = answerTo<K>(name, SAID_WHEN_LOST[input.kind])
    if ('text' in input)
      messages.set(name, {
        press: name,
        sessionId: input.sessionId,
        text: input.text,
        attachments: ('attachments' in input && input.attachments) || [],
      })
    void post('/api/command', input, name)
      .then(async (reply) => {
        if (!reply.ok && reply.status !== 409) throw new Error('Connection lost.')
        presses.get(name)?.(await reply.json())
      })
      // The answer is lost: the next link asks for it.
      .catch(() => {
        if (link === madeOn) endLink?.()
      })
    return answer
  }
  /** What became of a message sent before the page was loaded again, and what there is to say. */
  async function whatBecameOf(
    message: PhoneMessageOnItsWay,
  ): Promise<{ went: boolean; said: string | null }> {
    messages.set(message.press, message)
    try {
      const answer = await answerTo<'send' | 'startAndSend'>(message.press)
      if (answer && 'notSent' in answer) return { went: false, said: answer.notSent.said }
      return { went: true, said: answer && 'kept' in answer ? answer.kept.why : null }
    } catch (error) {
      return { went: false, said: (error as Error).message }
    }
  }
  /** Asks what became of an earlier link's press, until it is known or this link ends too. */
  async function askAbout(name: string): Promise<void> {
    const asking = link
    while (presses.has(name) && endLink !== null && link === asking) {
      const reply = await post('/api/press', {}, name).catch(() => null)
      const answer = reply?.ok ? await reply.json().catch(() => null) : null
      if (answer !== null) return void presses.get(name)?.(answer)
      await new Promise((done) => setTimeout(done, ASK_AGAIN_MS))
    }
  }
  async function command<K extends PhoneCommand['kind']>(
    input: Extract<PhoneCommand, { kind: K }>,
  ): Promise<RuntimeCommandResult<K>> {
    if (kindsPressed.has(input.kind)) return press<K>(input)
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
  /** A picture a message handed over, through this link: one that failed is asked for by the next. */
  function sentPictureUrl(
    sessionId: string,
    ...place: [ordinal: number, part: number, at: number]
  ): string {
    return `/sent/${encodeURIComponent(sessionId)}/${place.join('/')}?${new URLSearchParams({ link })}`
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
    async pasteImage(input, picture) {
      const sent = picture?.size
        ? await handFile(picture, picture.name, input?.cwd).catch(() => [])
        : []
      return sent[0] ?? { refusal: NOT_PASTED, summary: NOT_PASTED }
    },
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
      takeBackWork: (input) => command<'takeBackWork'>({ kind: 'takeBackWork', ...input }),
      closeWork: (input) => command<'closeWork'>({ kind: 'closeWork', ...input }),
    } satisfies Pick<
      ClientApi['screen'],
      'capabilities' | 'readConversationIdentities' | 'takeBackWork' | 'closeWork'
    >,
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
      decideInstruction: (input) =>
        command<'decideInstruction'>({ kind: 'decideInstruction', ...input }),
    } satisfies Pick<
      ClientApi['agents'],
      'agentIdentities' | 'setDefaultApprovalMode' | 'decideInstruction'
    >,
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
      whatBecameOfHeldMessages: (input) =>
        command<'whatBecameOfHeldMessages'>({ kind: 'whatBecameOfHeldMessages', ...input }),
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
      cancelQueuedMessage: (input) =>
        command<'cancelQueuedMessage'>({ kind: 'cancelQueuedMessage', ...input }),
      takeBackAndStop: (input) => command<'takeBackAndStop'>({ kind: 'takeBackAndStop', ...input }),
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
      // A folder has nothing to show on a phone, so its path stays plain words. A server's file is
      // opened like any other: no copy of it is kept.
      resolveMessagePaths: async (ask) =>
        (await command<'resolveMessagePaths'>({ kind: 'resolveMessagePaths', ...ask })).map(
          (path): MessagePath =>
            path.found && path.kind === 'file'
              ? { ...path, opens: true, onServer: undefined }
              : { text: path.text, found: false },
        ),
      openMessagePath: async ({ sessionId, text }): Promise<OpenMessagePathResult> => {
        const failed = openNamed({ conversation: sessionId ?? '', path: text })
        if (failed === null) return { ok: true, did: 'opened' }
        return { ok: false, reason: 'failed', why: SHOWN_FAILURE_SAYS[failed] }
      },
    } satisfies Pick<
      ClientApi['sessions'],
      | 'personsQueue'
      | 'listConversations'
      | 'listRecentConversations'
      | 'whatEachConversationIsWaitingOn'
      | 'listStarredConversations'
      | 'processMemory'
      | 'whatBecameOfHeldMessages'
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
      | 'cancelQueuedMessage'
      | 'takeBackAndStop'
      | 'interrupt'
      | 'cancelLaunch'
      | 'onEvent'
      | 'onLiveness'
      | 'respondUserInput'
      | 'respondPermission'
      | 'decideMoveRequest'
      | 'answerAction'
      | 'resolveLink'
      | 'resolveMessagePaths'
      | 'openMessagePath'
    >,
  }
  return {
    client,
    decideMcpServerRequest: (requestId: string, approve: boolean) =>
      command<'decideMcpServerRequest'>({ kind: 'decideMcpServerRequest', requestId, approve }),
    readTheme,
    themeFileUrl,
    sentPictureUrl,
    openFile,
    openNamed,
    wentOn: () => void (heardAt = Date.now()),
    messagesOnTheirWay: () => [...messages.values()],
    whatBecameOf,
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
      const closed = (): void => {
        if (handlers.isCurrent()) endLink = null
        handlers.closed()
      }
      const listen = (): void => {
        clearTimeout(silence)
        silence = setTimeout(end, silentFor)
      }
      const end = (): void => {
        clearTimeout(silence)
        socket.onclose = null
        socket.close()
        closed()
      }
      listen()
      socket.onmessage = (event) => {
        if (!handlers.isCurrent()) return
        const notice = JSON.parse(event.data) as PhoneNotice
        if (notice.kind === 'link') {
          link = notice.id
          endLink = end
          silentFor = 3 * notice.beat
        }
        heardAt = Date.now()
        listen()
        switch (notice.kind) {
          case 'link':
            if (notice.zone) for (const listener of zoneHeard) listener(notice.zone)
            handlers.ready()
            for (const name of presses.keys()) void askAbout(name)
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
        closed()
      }
      return socket
    },
  }
}

// The same injection as desktop. Only the domains used by the phone entry are provided.
export const PHONE_CLIENT: InjectionKey<ReturnType<typeof phoneClient>['client']> = CLIENT_PROVIDERS
