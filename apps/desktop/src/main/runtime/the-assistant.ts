import type { RuntimeEvent } from '@brobot2/runtime'
import { clip, errorMessage } from '@brobot2/runtime/wire-values'
import type { TranscriptEvent } from '../../shared/conversation-events'
import { OPENS_IN_WINDOW, type AskedOfWindow, type AsksWindow } from '../../shared/asked-of-window'
import type { AssistantStands } from '../../shared/assistant'
import type { Exchange } from '../../shared/last-exchange'
import { putTogether, type WordsPutTogether } from './agents-words'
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
  tellNow(conversation: string, words: WordsPutTogether): Promise<void>
}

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
  private readonly lastTurnCut = new Set<string>()

  constructor(private readonly host: TheAssistantHost) {}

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
  asking(conversation: string, askWindow: AsksWindow): AsksWindow {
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

  /** The turn that took what an assistant passed on has ended: that one hears how, once. */
  whatWasPassedOnEnded(conversation: string, ending: TranscriptEvent, by: string): void {
    const assistant = this.host.now(by)
    if (assistant === null || ending.type !== 'turn') return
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
    this.host.tellNow(assistant, putTogether([how, ...words], '\n\n')).catch((error: unknown) => {
      console.warn(`Could not tell the assistant of an answer: ${errorMessage(error)}`)
    })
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
    return this.isNow(on, this.evenWhileOff())
  }

  isNow(on: boolean, conversation: string | null): AssistantStands {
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
