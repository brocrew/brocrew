import { errorMessage } from '@brobot2/runtime/wire-values'
import type { TranscriptEvent } from '../../shared/conversation-events'
import type { AsksWindow } from '../../shared/asked-of-window'
import type { Exchange } from '../../shared/last-exchange'
import { wordsBlock } from './tool-families/documents'

interface TheAssistantHost {
  kept(): { read(): string | null; write(sessionId: string | null): void } | undefined
  /** The conversation that stands for this one now, or null when it is gone or archived. */
  now(conversation: string): string | null
  /** Ends its program, if one runs, as soon as it is idle. */
  stopOnceIdle(conversation: string, why: string): void
  /** The agent and its conversation: "Ada (W2.1 · Weekly report)". */
  named(conversation: string): string
  lastExchange(conversation: string): Exchange
  tellNow(conversation: string, words: string): Promise<void>
}

/** Which conversation the person chose as their assistant. It alone may ask things of the window. */
export class TheAssistant {
  /** What was on the person's screen as they last wrote to it. */
  private screen: string | null = null

  constructor(private readonly host: TheAssistantHost) {}

  conversation(): string | null {
    const kept = this.host.kept()?.read() ?? null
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

  /** Asks the window while it is the one chosen, also from a turn that began before the choice moved. */
  asking(conversation: string, askWindow: AsksWindow): AsksWindow {
    return async (asked) =>
      this.isIt(conversation)
        ? askWindow(asked)
        : { done: false, says: 'This conversation is no longer the person’s assistant.' }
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
      answer === null ? 'They wrote nothing back.' : `Their last words:\n\n${wordsBlock(answer)}`
    this.host.tellNow(assistant, `${how}\n\n${words}`).catch((error: unknown) => {
      console.warn(`Could not tell the assistant of an answer: ${errorMessage(error)}`)
    })
  }

  /** One that is being archived is the assistant no more, also when it comes back. */
  areArchived(conversations: readonly string[]): void {
    const assistant = this.conversation()
    if (assistant !== null && conversations.includes(assistant)) this.host.kept()?.write(null)
  }

  /** An agent is handed its tools when its program starts, so one that runs starts again with them. */
  choose(sessionId: string | null): string | null {
    const before = this.conversation()
    this.host.kept()?.write(sessionId)
    const now = this.conversation()
    if (now !== before) {
      this.screen = null
      for (const one of [before, now])
        if (one !== null) this.host.stopOnceIdle(one, 'its tools change')
    }
    return now
  }
}
