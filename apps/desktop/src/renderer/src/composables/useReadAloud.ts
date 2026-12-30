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
import {
  NOBODYS_VOICE,
  type SpeakingAgent,
  type SpeakingClient,
  type SpeakingPhase,
  type SpokenResult,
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

interface Reader {
  /** Null is the computer's own voice. */
  readonly chosen: SpeechPlugin | null
  /** Until somebody chose, agents can speak through this one, so the own voice takes its turn there. */
  readonly line: SpeechPlugin | null
}

/** `stopped` also where another text took its place. */
type Ended = 'read' | 'stopped' | 'failed'

async function begin(
  key: string,
  whoReadsNow: () => Promise<Reader>,
  read: (
    who: Reader,
    signal: AbortSignal,
    phase: (now: SpeakingPhase) => void,
  ) => Promise<SpokenResult>,
): Promise<Ended> {
  const before = current
  before?.end.abort()
  const end = new AbortController()
  let who: Reader = { chosen: null, line: null }
  const mine = (async (): Promise<SpokenResult> => {
    // The line to the plugin is free again before the next text takes it.
    await before?.over
    // Another BroCrew on this computer may have changed the choice, and doesn't tell this one.
    who = await whoReadsNow()
    if (end.signal.aborted) return { ok: true }
    return read(who, end.signal, (now) => {
      if (!end.signal.aborted) pressed.value = { key, now }
    })
  })()
  current = { end, over: mine }
  pressed.value = { key, now: 'starting' }
  const result = await mine
  if (end.signal.aborted) return 'stopped'
  current = null
  pressed.value = result.ok ? null : { key, now: 'failed', why: why(result, who.chosen) }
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
  const whoReadsNow = async (): Promise<Reader> => {
    await read()
    const { chosen, plugins, decided } = state.value
    return { chosen, line: decided ? null : (plugins?.[0] ?? null) }
  }
  return computed(() => {
    if (!client) return null
    const who = whoReads(state.value)
    // Without a voice of the computer's own, a plugin that speaks can still be chosen here.
    if (!hasOwnVoice() && who.choices.length === 1) return null
    return {
      who,
      choose,
      /** Asks again who there is. */
      look: read,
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
        return begin(keyOf(by.sessionId, item), whoReadsNow, async (reader, signal, phase) => {
          const { chosen, line } = reader
          if (chosen) return throughThe(chosen, client, paragraphs, agent, signal, phase)
          if (line) {
            const came = await throughThe(line, client, paragraphs, NOBODYS_VOICE, signal, phase)
            // Where it isn't running, no agent speaks through it either.
            if (came.ok || !came.off || signal.aborted) return came
          }
          return readWithOwnVoice(paragraphs, signal, () => phase('playing'))
        })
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

interface ReadAloud extends Pick<AReader, 'who' | 'whyNot'> {
  readonly choose: (plugin: string | null) => void
  readonly look: () => void
  readonly of: (item: Words) => Reading | 'failed' | null
  readonly press: (item: Words) => void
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
        choose: (plugin) => void choose(plugin),
        look: () => void look(),
        of,
        whyNot,
        press(item) {
          const reading = of(item)
          if (reading !== null && reading !== 'failed') return stopReading()
          const { sessionId, meta } = conversation()
          void start({ sessionId, profileId: meta?.profileId, name: agentName.value }, item)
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
      press(): void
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
      press: () => reader.press(words()),
    }
  })
}
