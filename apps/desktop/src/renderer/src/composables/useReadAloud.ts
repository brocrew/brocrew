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
}

/** One text at a time in this window; a second press on another one ends the first. */
const pressed = shallowRef<Pressed | null>(null)
/** Whether this window reads something aloud, or is about to. */
export const isReadingAloud = computed(
  () => pressed.value !== null && pressed.value.now !== 'failed',
)
let current: { readonly end: AbortController; readonly over: Promise<unknown> } | null = null

function stop(): void {
  current?.end.abort()
  pressed.value = null
}
// Before the microphone opens, so that it hears the person and not what is read.
watch(microphoneIsOpen, (isOpen) => isOpen && stop(), { flush: 'sync' })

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

async function begin(
  key: string,
  /** Who reads now, null for the computer's own voice; undefined where a person has to choose. */
  whoReadsNow: () => Promise<SpeechPlugin | null | undefined>,
  read: (
    who: SpeechPlugin | null,
    signal: AbortSignal,
    phase: (now: SpeakingPhase) => void,
  ) => Promise<SpokenResult>,
  haveThemChoose: () => void,
): Promise<void> {
  const before = current
  before?.end.abort()
  const end = new AbortController()
  let who: SpeechPlugin | null | undefined
  const mine = (async (): Promise<SpokenResult> => {
    // The line to the plugin is free again before the next text takes it.
    await before?.over
    // Another BroCrew on this computer may have changed the choice, and doesn't tell this one.
    who = await whoReadsNow()
    if (end.signal.aborted) return { ok: true }
    if (who === undefined) {
      haveThemChoose()
      return { ok: true }
    }
    return read(who, end.signal, (now) => {
      if (!end.signal.aborted) pressed.value = { key, now }
    })
  })()
  current = { end, over: mine }
  pressed.value = { key, now: 'starting' }
  const result = await mine
  if (end.signal.aborted) return
  current = null
  pressed.value = result.ok ? null : { key, now: 'failed', why: why(result, who ?? null) }
}

interface ReadAloud {
  readonly who: ReturnType<typeof whoReads>
  readonly choose: (plugin: string | null) => Promise<void>
  /** Asks again who there is. */
  readonly look: () => Promise<void>
  readonly of: (item: Words) => Reading | 'failed' | null
  readonly whyNot: () => string | undefined
  /** Reads it, or ends that; has the person choose with `choose` first, where nobody has yet. */
  readonly press: (item: Words, paragraphs: readonly string[], choose: () => void) => void
}
const READ_ALOUD: InjectionKey<ComputedRef<ReadAloud | null>> = Symbol('reads a text aloud')

/** Given by the pane, which knows whose words these are. */
export function provideReadAloud(
  conversation: () => { sessionId: string; meta: { profileId?: string | null } | null },
  agentName: Readonly<Ref<string | null>>,
): void {
  const client = useClientApi().desktop?.speaking
  const { state, read, choose } = useSpeakingChoice(client)
  const whoReadsNow = async (): Promise<SpeechPlugin | null | undefined> => {
    await read()
    if (whoReads(state.value).discovering) await read(true)
    const chosen = state.value.chosen
    return whoReads(state.value).inUse === null || (!chosen && !hasOwnVoice()) ? undefined : chosen
  }
  const keyOf = (item: Words): string => `${conversation().sessionId} ${item.ordinal ?? item.id}`
  provide(
    READ_ALOUD,
    computed(() => {
      if (!client) return null
      const who = whoReads(state.value)
      const own = hasOwnVoice()
      const choices = own ? who.choices : who.choices.filter((one) => one.id !== null)
      if (choices.length === 0 && !who.pluginsUnavailable) return null
      return {
        who: { ...who, choices },
        choose,
        look: () => read(true),
        of: (item) => (pressed.value?.key === keyOf(item) ? pressed.value.now : null),
        whyNot: () => pressed.value?.why,
        press(item, paragraphs, haveThemChoose) {
          const key = keyOf(item)
          if (pressed.value?.key === key && pressed.value.now !== 'failed') {
            stop()
            return
          }
          const slug = foldProfileName(conversation().meta?.profileId || DEFAULT_PROFILE_ID)
          const agent = { slug, name: agentName.value?.trim() || slug }
          if (!who.discovering && (who.inUse === null || (!own && !state.value.chosen))) {
            return haveThemChoose()
          }
          void begin(
            key,
            whoReadsNow,
            async (chosen, signal, phase) =>
              chosen
                ? throughThe(chosen, client, paragraphs, agent, signal, phase)
                : readWithOwnVoice(paragraphs, signal, () => phase('playing')),
            haveThemChoose,
          )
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
  const paragraphs = computed(() => {
    const { endsTurn, streaming, text } = words()
    return endsTurn && !streaming ? spokenParagraphs(text) : []
  })
  return computed(() => {
    const reader = aloud?.value
    if (!reader || paragraphs.value.length === 0) return null
    const now = reader.of(words())
    return {
      who: reader.who,
      choose: reader.choose,
      look: reader.look,
      now,
      why: now === 'failed' ? reader.whyNot() : undefined,
      canPress: !microphoneIsOpen.value,
      press: (choose) => reader.press(words(), paragraphs.value, choose),
    }
  })
}
