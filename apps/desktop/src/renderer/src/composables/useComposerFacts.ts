import { computed, type ComputedRef } from 'vue'
import type { AgentState } from '../../../shared/agent-state-contracts'
import { providerIsYetToStart } from '../../../shared/agent-state'
import { stopJoinsThatAsk } from '../lib/stop-unanswered'
import { THE_COMPACT_COMMAND, type CompactionFacts } from '../lib/compaction-offer'
import type { SessionRecord } from '../lib/session-record'
import type { SessionPanel } from '../lib/session-panel'
import { CLOSING_BLOCK, DISCONNECTED_BLOCK, SIGN_IN_SUPERSEDED_BLOCK } from '../lib/send-refusals'
import { aCommandInTheBox, aCommandTakesNoAttachmentsYet } from '../lib/a-command-with-files'
import type { SendBlock } from '../lib/composer-notice'
import { takesAMessage, type ComposerState } from '../lib/composer-state'
import { isWorking } from '../lib/who-is-idle'
import type { ConversationPaneProps } from '../lib/conversation-pane-props'

/** What the composer may do now: its state, what blocks a send, the go-ahead and Stop. */
export function useComposerFacts(
  props: Pick<ConversationPaneProps, 'draft' | 'handing' | 'identities' | 'launching' | 'record'>,
  control: ComputedRef<SessionRecord['control']>,
  panel: ComputedRef<SessionPanel>,
  agentState: ComputedRef<AgentState | undefined>,
  signInSuperseded: ComputedRef<boolean>,
  who: ComputedRef<string>,
  /** Given where the header above has no Check again of its own. */
  checkAgain?: () => void,
) {
  /** A send is on its way in: the agent state is active while the status is still idle. */
  const yetToStart = computed(() =>
    providerIsYetToStart(control.value.status, props.record.agentState, props.launching),
  )

  // Drawn from its ledger while a turn runs, needing you or not: no Stop and send.
  const runsWithoutThisWindow = computed(
    () =>
      props.record.phase === 'recorded' &&
      agentState.value !== undefined &&
      (isWorking(agentState.value) ||
        (agentState.value.is === 'disconnected' && agentState.value.working === true)),
  )
  const aTurnOnItsPage = computed(() =>
    ['working', 'waiting_permission'].includes(control.value.status),
  )

  /**
   * Frozen on the cards in this window's fold or on the host's waiting_permission,
   * so either one lagging still freezes it.
   */
  const composerState = computed<ComposerState>(() => {
    if (props.launching === true) return 'busy'
    // A view drawn from its ledger takes its next message, ahead of the cards: a card there
    // is answered by the window holding it or by taking it over. Busy while a turn runs.
    if (props.record.phase === 'recorded') return runsWithoutThisWindow.value ? 'busy' : 'idle'
    if (panel.value.permissions.length + panel.value.questions.length > 0) return 'frozen'
    // The host holds it on a person even when the card is outside this window's fold.
    if (control.value.status === 'waiting_permission') return 'frozen'
    // Busy before the provider reports working.
    if (yetToStart.value) return 'busy'
    return control.value.status === 'idle' ? 'idle' : 'busy'
  })

  /**
   * Read from meta, not the transcript fold: a fold paged back into history may not
   * hold the queued item.
   */
  const hasQueued = computed(() => (props.record.meta?.queued?.length ?? 0) > 0)
  const disconnected = computed(() => props.record.meta?.liveness.state === 'disconnected')

  /**
   * Not sendBlocked, which also judges the draft; a compaction sends none. state is
   * composerState, so a new ComposerState fails to compile until CompactionFacts names it.
   */
  const compaction = computed<CompactionFacts>(() => ({
    state: composerState.value,
    closing: props.record.phase === 'closing',
    signInSuperseded: signInSuperseded.value,
    hasQueued: hasQueued.value,
    // The person's own /compact, queued behind the turn.
    compactionIsWaiting: (props.record.meta?.queued ?? []).some(
      (held) =>
        held.attribution !== 'app_authored' &&
        held.text.trim().split(/\s/)[0] === THE_COMPACT_COMMAND,
    ),
    who: who.value,
  }))

  /** busy keeps a double click from sending two go-aheads. */
  const canGoAhead = computed(
    () =>
      composerState.value === 'idle' &&
      !props.record.busy &&
      !signInSuperseded.value &&
      !disconnected.value,
  )

  /** Title for an idle composer whose go-ahead is off, where no turn is running to wait for. */
  const GO_AHEAD_WAITS_FOR_AN_ANSWER = 'Wait for the reply, then start.'

  /** Reasons this window knows; the host still checks the rest. */
  const sendBlocked = computed<SendBlock[]>(() => {
    // Most important first: the composer's hint takes the first.
    const reasons: SendBlock[] = []
    if (disconnected.value) {
      // Said here and not under the header, where a line that comes and goes moves the page.
      const { checking, detail } = props.record.meta!.liveness
      reasons.push(
        checking
          ? { words: 'Checking…' }
          : {
              words: detail ?? DISCONNECTED_BLOCK,
              ...(checkAgain && { fixes: [{ label: 'Check again', press: checkAgain }] }),
            },
      )
    }
    // Set by the host when it drew the view, in its own words.
    const cannot = props.record.meta?.cannotTakeAMessage ?? null
    if (cannot !== null) reasons.push({ words: cannot })
    // Before the state check, so a conversation closing with a card open says closing,
    // not the card's advice.
    if (props.record.phase === 'closing') reasons.push({ words: CLOSING_BLOCK })
    if (!takesAMessage(composerState.value)) return reasons
    if (signInSuperseded.value) reasons.push({ words: SIGN_IN_SUPERSEDED_BLOCK })
    const command = aCommandInTheBox(props.draft, control.value.commands)
    if (command !== null && props.handing.staged.length > 0)
      reasons.push({
        words: aCommandTakesNoAttachmentsYet(),
        fixes: [{ label: 'Remove attachments', press: () => props.handing.stage([]) }],
      })
    return reasons
  })

  /**
   * Asked of the facts, not sendBlocked, which leaves out a superseded sign-in while frozen.
   * Frozen is not a bar: the card is answered first.
   */
  const canTakeAMessage = computed(
    () =>
      (props.record.meta?.cannotTakeAMessage ?? null) === null &&
      !disconnected.value &&
      props.record.phase !== 'closing' &&
      !signInSuperseded.value &&
      props.record.window.atTail,
  )

  /**
   * Stop is off while closing (teardown ends the turn) and while a send is in but the
   * provider has not started, except during the host's own start. Read by the button and Esc.
   */
  const itsStartCanBeStopped = computed(() => {
    const state = agentState.value
    return state?.is === 'active' && state.starting === true
  })
  const interruptible = computed(
    () =>
      props.record.phase !== 'closing' &&
      (props.launching === true ||
        itsStartCanBeStopped.value ||
        (!yetToStart.value && (!runsWithoutThisWindow.value || aTurnOnItsPage.value))),
  )

  /** Read off control, not the paged window: it is a claim about now. */
  const stopUnansweredWords = computed(() =>
    control.value.stopUnanswered === null
      ? null
      : stopJoinsThatAsk(
          control.value.stopUnanswered,
          props.record.meta?.provider ?? null,
          props.identities ?? null,
        ),
  )

  return {
    yetToStart,
    runsWithoutThisWindow,
    aTurnOnItsPage,
    composerState,
    hasQueued,
    compaction,
    canGoAhead,
    GO_AHEAD_WAITS_FOR_AN_ANSWER,
    sendBlocked,
    canTakeAMessage,
    interruptible,
    stopUnansweredWords,
  }
}
