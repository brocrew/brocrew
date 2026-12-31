import {
  computed,
  inject,
  provide,
  shallowRef,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from 'vue'
import { DEFAULT_PROFILE_ID, foldProfileName } from '../../../shared/profile-name'
import type {
  SpeakingAgent,
  SpeakingClient,
  SpeakingPhase,
  SpokenResult,
} from '../../../shared/speaking'
import type { SpeechPlugin } from '../../../shared/speech-choice'
import { useClientApi } from '../client-provider/injection'
import { spokenParagraphs } from '../lib/markdown'
import { hasOwnVoice, readWithOwnVoice } from '../lib/own-voice'
import { microphoneIsOpen } from '../lib/voice-input'
import type { AssistantItem, TranscriptItem } from '../lib/transcript'
import { useSpeakingChoice, whoReads } from './useSpeechChoice'

type Words = AssistantItem & Pick<TranscriptItem, 'ordinal'>

/** `starting`: asked for, and nothing is heard yet. */
export type Reading = 'starting' | SpeakingPhase
interface Pressed {
  /** The text it was, in this window. */
  readonly key: string
  readonly now: Reading | 'failed'
  readonly why?: string
  readonly offPlugin?: string
}

/** One text at a time in this window; a second press on another one ends the first. */
const pressed = shallowRef<Pressed | null>(null)
/** Whether this window reads something aloud, or is about to. */
export const isReadingAloud = computed(
  () => pressed.value !== null && pressed.value.now !== 'failed',
)
let current: { readonly end: AbortController; readonly over: Promise<unknown> } | null = null

/** Ends what this window reads aloud. */
export function stopReading(): void {
  current?.end.abort()
  pressed.value = null
}
// Before the microphone opens, so that it hears the person and not what is read.
watch(microphoneIsOpen, (isOpen) => isOpen && stopReading(), { flush: 'sync' })

function why(result: Extract<SpokenResult, { ok: false }>, plugin: SpeechPlugin | null): string {
  if (result.error !== null) return result.error
  const name = plugin?.name ?? 'Your computer'
  return result.off
    ? `${name} isn’t running. See Settings → Plugins.`
    : `${name} didn’t answer. Try again.`
}

async function throughThe(
  plugin: SpeechPlugin,
  client: SpeakingClient,
  paragraphs: readonly string[],
  agent: SpeakingAgent,
  signal: AbortSignal,
  phase: (now: SpeakingPhase) => void,
): Promise<SpokenResult> {
  const id = crypto.randomUUID()
  const deaf = client.onPhase((of, now) => {
    if (of === id) phase(now)
  })
  const stop = (): void => void client.stop(id)
  signal.addEventListener('abort', stop)
  try {
    return await client.speak(id, plugin.id, paragraphs.join('\n\n'), agent)
  } catch (error) {
    console.warn('Reading aloud failed.', error)
    return { ok: false, error: null }
  } finally {
    signal.removeEventListener('abort', stop)
    deaf()
  }
}

/** `stopped` also where another text took its place; `unchosen` where a person has to choose first. */
type Ended = 'read' | 'stopped' | 'failed' | 'unchosen'

async function begin(
  key: string,
  /** Who reads now, null for the computer's own voice; undefined where a person has to choose. */
  whoReadsNow: () => Promise<SpeechPlugin | null | undefined>,
  read: (
    who: SpeechPlugin | null,
    signal: AbortSignal,
    phase: (now: SpeakingPhase) => void,
  ) => Promise<SpokenResult | 'stopped'>,
  isReady: (plugin: string) => boolean,
): Promise<Ended> {
  const before = current
  before?.end.abort()
  const end = new AbortController()
  let who: SpeechPlugin | null | undefined
  let heardReady = false
  const mine = (async (): Promise<SpokenResult | 'stopped'> => {
    // The line to the plugin is free again before the next text takes it.
    await before?.over
    // Another BroCrew on this computer may have changed the choice, and doesn't tell this one.
    who = await whoReadsNow()
    if (end.signal.aborted || who === undefined) return { ok: true }
    const pluginId = who?.id
    const unwatch = pluginId
      ? watch(
          () => isReady(pluginId),
          (ready) => {
            heardReady = ready
          },
          { flush: 'sync' },
        )
      : undefined
    try {
      return await read(who, end.signal, (now) => {
        if (!end.signal.aborted) pressed.value = { key, now }
      })
    } finally {
      unwatch?.()
    }
  })()
  current = { end, over: mine }
  pressed.value = { key, now: 'starting' }
  const result = await mine
  if (end.signal.aborted) return 'stopped'
  current = null
  // Another window's text ended it: the computer's own voice is one for all windows.
  if (result === 'stopped') {
    pressed.value = null
    return result
  }
  const offPlugin = !result.ok && result.off && result.error === null ? who : null
  const recovered = offPlugin && heardReady && isReady(offPlugin.id)
  pressed.value =
    result.ok || recovered
      ? null
      : { key, now: 'failed', why: why(result, who ?? null), offPlugin: offPlugin?.id }
  if (who === undefined) return 'unchosen'
  return result.ok ? 'read' : 'failed'
}

/** Whose words a text is. */
export interface Speaker {
  readonly sessionId: string
  readonly profileId: string | null | undefined
  /** The agent's name, where it is known. */
  readonly name: string | null
}
const keyOf = (sessionId: string, item: Words): string => `${sessionId} ${item.ordinal ?? item.id}`

/** What is read aloud of these words: none in the middle of a turn. */
export const readable = ({ endsTurn, streaming, text }: Words): string[] =>
  endsTurn && !streaming ? spokenParagraphs(text) : []

/** What a press beside a text does, whoever asked for it; null where nothing here can read aloud. */
export function useReader() {
  const client = useClientApi().desktop?.speaking
  const { state, read, choose } = useSpeakingChoice(client)
  watch(
    () => state.value.plugins,
    (plugins, previous) => {
      const id = pressed.value?.offPlugin
      if (
        id &&
        plugins?.some((one) => one.id === id && one.ready) &&
        !previous?.some((one) => one.id === id && one.ready)
      )
        pressed.value = null
    },
  )
  const whoReadsNow = async (): Promise<SpeechPlugin | null | undefined> => {
    await read()
    // An unknown list cannot tell us that the computer's voice is the only one.
    if (whoReads(state.value).discovering) await read(true)
    const chosen = state.value.chosen
    return whoReads(state.value).inUse === null || (!chosen && !hasOwnVoice()) ? undefined : chosen
  }
  return computed(() => {
    if (!client) return null
    const who = whoReads(state.value)
    const own = hasOwnVoice()
    const choices = own ? who.choices : who.choices.filter((one) => one.id !== null)
    if (choices.length === 0 && !who.pluginsUnavailable) return null
    return {
      who: { ...who, choices, inUse: own || state.value.chosen ? who.inUse : null },
      choose,
      /** Asks again who there is. */
      look: () => read(true),
      now: (sessionId: string, item: Words): Reading | 'failed' | null => {
        const key = keyOf(sessionId, item)
        return pressed.value?.key === key ? pressed.value.now : null
      },
      whyNot: () => pressed.value?.why,
      /** Reads it, in place of what this window reads now; answers when it is over. */
      start(by: Speaker, item: Words): Promise<Ended> {
        const paragraphs = readable(item)
        const slug = foldProfileName(by.profileId || DEFAULT_PROFILE_ID)
        const agent = { slug, name: by.name?.trim() || slug }
        return begin(
          keyOf(by.sessionId, item),
          whoReadsNow,
          async (chosen, signal, phase) =>
            chosen
              ? throughThe(chosen, client, paragraphs, agent, signal, phase)
              : readWithOwnVoice(paragraphs, signal, () => phase('playing')),
          (id) => state.value.plugins?.some((one) => one.id === id && one.ready) === true,
        )
      },
    }
  })
}
type AReader = NonNullable<ReturnType<typeof useReader>['value']>

/** Once these words sound or wait for an agent to finish speaking; never, where they end before. */
export const onceHeard = (reader: AReader, sessionId: string, item: Words): Promise<Reading> =>
  new Promise((resolve) => {
    const end = watch(pressed, () => {
      const now = reader.now(sessionId, item)
      if (now === 'starting') return
      end()
      if (now === 'playing' || now === 'waiting') resolve(now)
    })
  })

interface ReadAloud extends Pick<AReader, 'who' | 'whyNot' | 'choose' | 'look'> {
  readonly of: (item: Words) => Reading | 'failed' | null
  /** Reads it, or ends that; has the person choose with `choose` first, where nobody has yet. */
  readonly press: (item: Words, choose: () => void) => void
}
const READ_ALOUD: InjectionKey<ComputedRef<ReadAloud | null>> = Symbol('reads a text aloud')

/** Given by the pane, which knows whose words these are. */
export function provideReadAloud(
  conversation: () => { sessionId: string; meta: { profileId?: string | null } | null },
  agentName: Readonly<Ref<string | null>>,
): void {
  const reader = useReader()
  provide(
    READ_ALOUD,
    computed(() => {
      if (!reader.value) return null
      const { who, choose, look, now, whyNot, start } = reader.value
      const of = (item: Words) => now(conversation().sessionId, item)
      return {
        who,
        choose,
        look,
        of,
        whyNot,
        async press(item, haveThemChoose) {
          const reading = of(item)
          if (reading !== null && reading !== 'failed') return stopReading()
          if (who.inUse === null && !who.discovering) return haveThemChoose()
          const { sessionId, meta } = conversation()
          const by = { sessionId, profileId: meta?.profileId, name: agentName.value }
          if ((await start(by, item)) === 'unchosen') haveThemChoose()
        },
      }
    }),
  )
}

/** Reading these words aloud, or null where they are not read: in the middle of a turn, or no words. */
export function useReadAloud(words: () => Words): ComputedRef<
  | (Pick<ReadAloud, 'who' | 'choose' | 'look'> & {
      readonly now: Reading | 'failed' | null
      readonly why: string | undefined
      /** Not while this window hears the person. */
      readonly canPress: boolean
      press(choose: () => void): void
    })
  | null
> {
  const aloud = inject(READ_ALOUD, null)
  const hasWords = computed(() => readable(words()).length > 0)
  return computed(() => {
    const reader = aloud?.value
    if (!reader || !hasWords.value) return null
    const now = reader.of(words())
    return {
      who: reader.who,
      choose: reader.choose,
      look: reader.look,
      now,
      why: now === 'failed' ? reader.whyNot() : undefined,
      canPress: !microphoneIsOpen.value,
      press: (choose) => reader.press(words(), choose),
    }
  })
}
