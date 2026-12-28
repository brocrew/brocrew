import { computed, nextTick, type Ref } from 'vue'
import type ConversationPane from '../components/ConversationPane.vue'
import { sendIntentFor } from '../components/PromptComposer.vue'
import type { AttentionRequest } from '../lib/attention'
import { aTurnIsRunning, takesAMessage, type ComposerState } from '../lib/composer-state'
import { conversationTitle, type ListedConversation } from '../lib/conversation-list'
import { answeredHere } from '../lib/owed-here'
import { isAnApproval } from '../lib/persons-queue-rows'
import { THE_AGENT } from '../lib/permission-offer'
import type { PersonsQueue } from '../lib/persons-queue'
import { oneAnswer } from '../lib/question-card'
import type { SendIntent, SessionStore } from '../lib/session-store'
import { isWorking } from '../lib/who-is-idle'

/** A conversation the assistant can stop or write to. */
export interface Reachable {
  readonly sessionId: string
  readonly name: string
  readonly title: string
  readonly working: boolean
  /** Open in another window, so that nothing can be done from here. */
  readonly elsewhere: boolean
}

/** Why something was not done. `waits-for-you`: a card is open there, which only a press answers. */
type NotDone = 'not-opened' | 'waits-for-you' | 'failed' | { readonly because: string }

export interface AssistantActs {
  /** The newest first; null until the list was read. */
  readonly reachable: Readonly<Ref<readonly Reachable[] | null>>
  readonly stop: (sessionId: string) => Promise<'stopping' | 'not-working' | NotDone>
  /** `dictated`: some of the words were spoken, so a name or a number may be misheard. */
  readonly tell: (
    sessionId: string,
    words: string,
    dictated: boolean,
  ) => Promise<'sent' | 'queued' | NotDone>
  /** Answers the one question open in the conversation on screen, where it takes only words. */
  readonly answer: (
    words: string,
    dictated: boolean,
  ) => Promise<
    | { readonly answered: string }
    | 'no-question'
    | 'several-questions'
    | 'choices'
    | 'begun'
    | Extract<NotDone, object>
  >
}

/** Stands under the words the assistant passes on, for the person and for the agent. */
const VIA_ASSISTANT = 'via assistant'
const marked = (words: string, dictated: boolean): string =>
  `${words}\n\n${VIA_ASSISTANT}${dictated ? ', dictated' : ''}`

/**
 * What the assistant does in a conversation. It goes there first and then does only what that page's
 * own Stop and Send would do now. What is half written there is never touched.
 */
export function useAssistantActs(options: {
  listed: () => readonly ListedConversation[] | null
  persons: PersonsQueue
  live: Readonly<Ref<readonly AttentionRequest[]>>
  store: SessionStore
  pane: Ref<InstanceType<typeof ConversationPane> | null>
  shown: Readonly<Ref<string | null>>
  goTo: (sessionId: string) => Promise<void>
  stopIt: (sessionId: string) => Promise<void>
  submitTo: (sessionId: string, text: string, intent: SendIntent) => Promise<boolean>
}): AssistantActs {
  const { listed, persons, live, store, pane, shown, goTo, stopIt, submitTo } = options

  /** The message box of a conversation, once it is on screen; null where it didn't open. */
  async function boxOf(sessionId: string) {
    await goTo(sessionId)
    await nextTick()
    return shown.value === sessionId ? (pane.value?.messageBox() ?? null) : null
  }

  /** Whether an approval or a program's own question is open there, on the page or in the lists. */
  function aCardWaits(
    sessionId: string,
    box: { readonly state: ComposerState; readonly asks: boolean },
  ): boolean {
    const there = (one: { readonly sessionId: string }): boolean => one.sessionId === sessionId
    return (
      box.state === 'frozen' ||
      box.asks ||
      live.value.some((one) => there(one) && !one.sent) ||
      (persons.view.value?.rows ?? []).some(
        (row) => there(row) && isAnApproval(row) && !answeredHere(row),
      )
    )
  }

  return {
    reachable: computed(
      () =>
        (listed() ?? null)?.map((row) => ({
          sessionId: row.sessionId,
          name: row.label,
          title: conversationTitle(row.label, row.named),
          working: isWorking(row.state),
          // The list says it of this window's own conversations, too.
          elsewhere: row.inAnotherWindow && !store.isLive(row.sessionId),
        })) ?? null,
    ),

    async stop(sessionId) {
      const box = await boxOf(sessionId)
      if (box === null) return 'not-opened'
      // Stopping there would refuse the card.
      if (aCardWaits(sessionId, box)) return 'waits-for-you'
      if (!aTurnIsRunning(box.state) || !box.stops) return 'not-working'
      await stopIt(sessionId)
      return store.get(sessionId)?.error ? 'failed' : 'stopping'
    },

    async tell(sessionId, words, dictated) {
      const box = await boxOf(sessionId)
      if (box === null) return 'not-opened'
      if (aCardWaits(sessionId, box) || !takesAMessage(box.state)) return 'waits-for-you'
      if (box.blocked !== null) return { because: box.blocked }
      const intent = sendIntentFor(box.state, false)
      if (!(await submitTo(sessionId, marked(words, dictated), intent))) return 'failed'
      return intent === 'queue' ? 'queued' : 'sent'
    },

    async answer(words, dictated) {
      const here = shown.value
      const asked = (persons.view.value?.rows ?? []).filter(
        (row) =>
          row.sessionId === here &&
          row.kind === 'a-question' &&
          !answeredHere(row) &&
          persons.presses.get(row.key)?.is !== 'sending',
      )
      const others =
        live.value.filter((one) => one.sessionId === here && one.kind === 'question').length +
        persons.workWaits.value.todos.rows.filter((one) => one.sessionId === here).length
      if (asked.length + others === 0) return 'no-question'
      if (asked.length + others > 1) return 'several-questions'
      const [row] = asked
      const parts = row?.question?.words?.parts ?? []
      const [part] = parts
      if (!row || !part || parts.length > 1 || part.options.length > 0 || !part.typed)
        return 'choices'
      if ([...persons.typedAnswers(row.requestId).values()].flat().join('').trim() !== '')
        return 'begun'
      await persons.answer(row, oneAnswer(part, marked(words, dictated)))
      const press = persons.presses.get(row.key)
      if (press?.is === 'refused') return { because: press.said }
      return { answered: row.chain[0]?.name ?? THE_AGENT }
    },
  }
}
