/** What stands of the person's assistant in this workspace. */
export interface AssistantStands {
  readonly on: boolean
  /** Its conversation; null before it is first used, and while it is off. */
  readonly conversation: string | null
}

/** `noProvider`: nothing is set up here that it could run on. */
export type AssistantStarted = AssistantStands | { readonly noProvider: true }

/** What the window leaves out of its lists, also while the assistant is off. */
export interface AssistantApart {
  readonly conversation: string
  /** Its agent by slug; absent where that agent has other conversations. */
  readonly agent?: string
}
