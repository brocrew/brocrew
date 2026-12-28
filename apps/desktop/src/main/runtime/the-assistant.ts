interface TheAssistantHost {
  kept(): { read(): string | null; write(sessionId: string | null): void } | undefined
  /** The conversation that stands for this one now, or null when it is gone. */
  now(conversation: string): string | null
  stopNowIfIdle(conversation: string, why: string): boolean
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

  /** With every message to it; one that says nothing of the screen forgets the one before. */
  sees(conversation: string, onScreen: string | undefined): void {
    if (onScreen === undefined && this.screen === null) return
    if (this.isIt(conversation)) this.screen = onScreen?.trim() || null
  }

  onScreenFor(conversation: string): string | null {
    return this.screen !== null && this.isIt(conversation) ? this.screen : null
  }

  /** An agent is handed its tools when its program starts, so an idle one starts again with them. */
  choose(sessionId: string | null): string | null {
    const before = this.conversation()
    this.host.kept()?.write(sessionId)
    const now = this.conversation()
    if (now !== before) {
      this.screen = null
      for (const one of [before, now])
        if (one !== null) this.host.stopNowIfIdle(one, 'its tools change')
    }
    return now
  }
}
