import type { RuntimeEvent } from '@brobot2/runtime'
import { clip, errorMessage } from '@brobot2/runtime/wire-values'
import type { TranscriptEvent } from '../../shared/conversation-events'
import { OPENS_IN_WINDOW, type AskedOfWindow, type AsksWindow } from '../../shared/asked-of-window'
import type { AssistantApart, AssistantStands, AssistantStarted } from '../../shared/assistant'
import type { Exchange } from '../../shared/last-exchange'
import { putTogether } from './agents-words'
import type { AssistantMaking } from './assistant-making'
import { sessionSpeakingAs, type Caller } from './conversation-caller'
import type { FactsAQueueCarries } from './message-records'
import type { AssistantKept } from './host-dependencies'
import { wordsBlock } from './tool-families/documents'

interface TheAssistantHost {
  kept(): AssistantKept | undefined
  /** The conversation that stands for this one now, or null when it is gone or archived. */
  now(conversation: string): string | null
  /** Out of the archive again, if it was put there. */
  bringBack(conversation: string): void
  /** Ends its program, if one runs, as soon as it is idle. */
  stopOnceIdle(conversation: string, why: string): void
  /** The agent and its conversation: "Ada (W2.1 · Weekly report)". */
  named(conversation: string): string
  lastExchange(conversation: string): Exchange
  changed(what: 'agents' | 'conversations'): void
  closed(): boolean
  tellNow(conversation: string, words: string, facts: FactsAQueueCarries): Promise<void>
  keepNotice(conversation: string, words: string, facts: FactsAQueueCarries): Promise<void>
  aCutStillGoesOn(conversation: string): boolean
  isReopening(conversation: string): boolean
  keepsForResume(ends: () => void, start: () => unknown): boolean
}

type TurnEnd = Extract<TranscriptEvent, { type: 'turn' }>

/** Something it does for the person through the window, until it has heard how that ended. */
interface PassedOn {
  readonly conversation: string
  readonly asked: Exclude<AskedOfWindow, { readonly kind: 'waiting' }>
  /** What the window said of it, once it has. */
  says: string | null
  /** Its turn may have ended early, so what its call answered may never have reached it. */
  cut: boolean
  /** The words last handed over say how it ended. */
  told: boolean
}

const ONLY_OPENS: ReadonlySet<string> = new Set(OPENS_IN_WINDOW)

/** Everything else goes by its kind, the word it was asked with. */
const PASSES_ON: Partial<Readonly<Record<AskedOfWindow['kind'], string>>> = {
  answer: 'Answer to',
  'to-do': 'To-do',
  write: 'Message to',
  start: 'New conversation with',
  draft: 'Unsent message to',
}

/** A line names the first two before it quotes the rest; `by` is the assistant that reads it. */
const NOT_QUOTED: ReadonlySet<string> = new Set(['kind', 'target', 'by'])

/** The person's assistant, one conversation. It alone may ask things of the window. */
export class TheAssistant {
  /** What was on the person's screen as they last wrote to it. */
  private screen: string | null = null
  private passedOn: readonly PassedOn[] = []
  /** Who passed on what each conversation has in hand, and how the last turn on it ended. */
  private readonly inHand = new Map<string, { by: ReadonlySet<string>; ended: TurnEnd | null }>()
  private readonly lastTurnCut = new Set<string>()

  /** Where a cut turn is kept to go on by itself at Resume. */
  private readonly goesOnAfterResume = new Set<string>()
  private beingMade: Promise<AssistantStarted> | null = null

  constructor(
    private readonly host: TheAssistantHost,
    private readonly making: AssistantMaking,
  ) {}

  conversation(): string | null {
    return this.stands().conversation
  }

  stands(): AssistantStands {
    const on = this.host.kept()?.read().on ?? false
    return { on, conversation: on ? this.evenWhileOff() : null }
  }

  /** The same one also while it is off: it is there again once it is switched on. */
  evenWhileOff(): string | null {
    const kept = this.host.kept()?.read().conversation ?? null
    return kept === null ? null : this.host.now(kept)
  }

  /**
   * The window asks this as it opens, before the program starts: its rules are the newest then.
   * While it is off too, for when it is switched on again.
   */
  async asTheWindowOpens(): Promise<AssistantStands> {
    const conversation = this.evenWhileOff()
    if (conversation !== null)
      await this.making.bringItsRulesUpToDate(conversation).catch((error: unknown) => {
        console.warn(`The assistant keeps the rules it has: ${errorMessage(error)}`)
      })
    return this.stands()
  }

  apart(): AssistantApart | null {
    const conversation = this.evenWhileOff()
    return conversation === null ? null : this.making.apart(conversation)
  }

  /** Two presses in a row make one assistant. */
  start(): Promise<AssistantStarted> {
    return (this.beingMade ??= this.ready().finally(() => {
      this.beingMade = null
    }))
  }

  private async ready(): Promise<AssistantStarted> {
    const stands = this.stands()
    if (!stands.on || stands.conversation !== null) return stands
    const made = await this.making.make()
    if (made === null) return { noProvider: true }
    // Switched off meanwhile: it is there for the next time.
    const now = this.isNow(this.stands().on, made)
    this.host.changed('conversations')
    this.host.changed('agents')
    return now
  }

  isCaller(by: Caller): boolean {
    const speaking = sessionSpeakingAs(by)
    return speaking !== null && this.isIt(speaking)
  }

  isIt(conversation: string): boolean {
    const chosen = this.conversation()
    return chosen !== null && chosen === this.host.now(conversation)
  }

  sees(conversation: string, onScreen: string): void {
    if (this.isIt(conversation)) this.screen = onScreen.trim() || null
  }

  onScreenFor(conversation: string): string | null {
    return this.screen !== null && this.isIt(conversation) ? this.screen : null
  }

  /** What was told goes with that turn; what a message sent meanwhile said of the screen stays. */
  wasTold(conversation: string, onScreen: string): void {
    if (this.screen === onScreen && this.isIt(conversation)) this.screen = null
  }

  /** Asks the window while it is the assistant, also from a turn that began before that ended. */
  asking(conversation: string, askWindow: AsksWindow | undefined): AsksWindow | undefined {
    if (askWindow === undefined || !this.isIt(conversation)) return undefined
    return async (asked) => {
      if (!this.isIt(conversation))
        return { done: false, says: 'This conversation is no longer the person’s assistant.' }
      if (asked.kind === 'waiting' || ONLY_OPENS.has(asked.kind)) return askWindow(asked)
      // A call can come in just after the stop that ended its turn, with the next turn begun.
      const cut = this.lastTurnCut.has(conversation)
      const one: PassedOn = { conversation, asked, says: null, cut, told: false }
      this.passedOn = [...this.passedOn, one]
      const did = await askWindow(asked)
      one.says = did.says
      return did
    }
  }

  /** A stop ends its turn, not what the window is doing for it: its next input says how that ended. */
  whatACutTurnPassedOn(conversation: string): string | null {
    const lines = this.passedOn.flatMap((one) => {
      if (one.conversation !== conversation) return []
      one.told = one.says !== null
      const { kind, target } = one.asked
      const what = [PASSES_ON[kind] ?? kind, target].filter(Boolean).join(' ')
      const rest = Object.entries(one.asked)
        .filter(([key, value]) => !NOT_QUOTED.has(key) && typeof value === 'string' && value !== '')
        .map(([, value]) => value)
        .join(', ')
      const quoted = rest === '' ? '' : `, “${clip(rest.replace(/\s+/g, ' '), 80)}”`
      const ended = one.says ?? 'Still being done. Your next input says how it ended.'
      return [`- ${what}${quoted}: ${ended}`]
    })
    if (lines.length === 0) return null
    return `A turn that is cut short does not stop what you do for the person. This is what became of it, whatever the calls themselves say:\n${lines.join('\n')}`
  }

  itsTurnEnded(
    conversation: string,
    { state, wordOf }: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    if (state === 'completed') this.lastTurnCut.delete(conversation)
    else this.lastTurnCut.add(conversation)
    // This app's own word for a failure: its provider may not have been handed the words.
    const reached = state !== 'failed' || wordOf !== 'this-app'
    this.passedOn = this.passedOn.filter((one) => {
      if (one.conversation !== conversation) return true
      const heard = one.told ? reached : state === 'completed' && one.says !== null && !one.cut
      one.told = false
      one.cut = true
      return !heard
    })
  }

  /** A turn begins there, with what an assistant passed on or with what is still in hand. */
  aTurnTook(conversation: string, passedOnBy: Iterable<string>): void {
    const by = new Set([...(this.inHand.get(conversation)?.by ?? []), ...passedOnBy])
    if (by.size > 0) this.inHand.set(conversation, { by, ended: null })
  }

  keepsForResume(conversation: string, ends: () => void, start: () => unknown): boolean {
    if (!this.host.keepsForResume(ends, start)) return false
    this.goesOnAfterResume.add(conversation)
    return true
  }

  noLongerWaitsForResume(conversation: string): void {
    this.goesOnAfterResume.delete(conversation)
    this.whatWasPassedOnEnded(conversation)
  }

  private goesOnByItself(conversation: string): boolean {
    // Only a kept cut goes on once the app has been closed.
    return (
      this.host.aCutStillGoesOn(conversation) ||
      (!this.host.closed() &&
        (this.host.isReopening(conversation) || this.goesOnAfterResume.has(conversation)))
    )
  }

  /**
   * A turn on it has ended, or what would have gone on by itself does not: each that passed it on
   * hears how it ended, once. While it still goes on by itself, nobody does.
   */
  whatWasPassedOnEnded(conversation: string, ending?: TurnEnd): void {
    const held = this.inHand.get(conversation)
    if (held === undefined) return
    if (ending !== undefined) held.ended = ending
    if (held.ended === null || this.goesOnByItself(conversation)) return
    this.inHand.delete(conversation)
    for (const by of held.by)
      this.tellHowItEnded(conversation, held.ended, by).catch((error: unknown) => {
        console.warn(`Could not tell the assistant of an answer: ${errorMessage(error)}`)
      })
  }

  /** What a turn cut before this start still had in hand. */
  hadInHand(conversation: string, by: readonly string[], ended: TurnEnd): void {
    if (by.length > 0) this.inHand.set(conversation, { by: new Set(by), ended })
  }

  /** The app closes: what does not go on at its next start is over. */
  theAppCloses(): void {
    for (const conversation of [...this.inHand.keys()]) this.whatWasPassedOnEnded(conversation)
  }

  private async tellHowItEnded(conversation: string, ending: TurnEnd, by: string): Promise<void> {
    const assistant = this.host.now(by)
    if (assistant === null) return
    if (assistant === this.host.now(conversation)) return
    const who = this.host.named(conversation)
    const { answer } = this.host.lastExchange(conversation)
    const how = {
      completed: `${who} ${answer === null ? 'is done with' : 'has answered'} what you passed on.`,
      interrupted: `${who} was stopped while on what you passed on.`,
      failed: `${who} could not finish what you passed on${
        ending.providerFailure ? `: ${ending.providerFailure.message}` : '.'
      }`,
    }[ending.state]
    const words =
      answer === null
        ? ['They wrote nothing back.']
        : [
            'Their last words:',
            {
              text: wordsBlock(answer),
              agents: 'unreadable' in answer ? [] : [[0, answer.text.length] as const],
            },
          ]
    const { text, agents } = putTogether([how, ...words], '\n\n')
    const facts = {
      appNotice: 'what-was-passed-on-was-answered',
      agentsWords: agents,
    } as const
    if (!this.host.closed()) return this.host.tellNow(assistant, text, facts)
    await this.host.keepNotice(assistant, text, facts)
  }

  /** One that is being archived is the assistant no more, also when it comes back. */
  areArchived(conversations: readonly string[]): void {
    const assistant = this.conversation()
    if (assistant !== null && conversations.includes(assistant))
      this.host.kept()?.write({ on: false, conversation: assistant })
  }

  /**
   * An agent is handed its tools when its program starts, so one that runs starts again with them.
   * One that was archived is switched on as the same one.
   */
  switch(on: boolean): AssistantStands {
    const kept = this.host.kept()?.read().conversation ?? null
    if (on && kept !== null) this.host.bringBack(kept)
    const stands = this.isNow(on, this.evenWhileOff())
    this.host.changed('agents')
    return stands
  }

  private isNow(on: boolean, conversation: string | null): AssistantStands {
    const before = this.conversation()
    this.host.kept()?.write({ on, conversation })
    const now = this.conversation()
    if (now !== before) {
      this.screen = null
      for (const one of [before, now])
        if (one !== null) this.host.stopOnceIdle(one, 'its tools change')
    }
    return this.stands()
  }
}
