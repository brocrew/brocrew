/**
 * Provider facts the renderer reads instead of branching on which provider a session runs;
 * a provider check in the renderer means an entry belongs here. `unwired` and `absent`
 * are different facts, and `available` can still differ per provider (see each `note`).
 */

export type CapabilityState =
  /** We offer it, and it works. */
  | 'available'
  /** The provider has it; **we have not built it**. A lead, not a limit. */
  | 'unwired'
  | 'absent'

export type ConnectionAuthMethod = 'sign-in' | 'api-key' | 'none'
export type ConnectionCredentialSource = 'provider-sign-in' | 'provider-api-key' | 'none'

/** Static connection choices; native protocols belong to each adapter's implementation. */
export interface ProviderConnectionCapabilities {
  readonly contractVersion: 1
  readonly authMethods: readonly ConnectionAuthMethod[]
  readonly additionalConnections: false
}

/**
 * One capability's standing with one provider. A discriminated union so an unavailable capability
 * cannot be declared without a reason a user could read; the `reason` is the string the UI shows.
 */
export type CapabilityStatus =
  | {
      readonly state: 'available'
      /** What it gives you, when "yes" is not the whole answer. */
      readonly note?: string
    }
  | { readonly state: 'unwired'; readonly reason: string }
  | {
      readonly state: 'absent'
      readonly reason: string
      /**
       * What the absence was checked against: a vendored type, SDK declaration, source file or
       * probe.
       */
      readonly checkedAgainst: string
    }

export function isAvailable(status: CapabilityStatus): boolean {
  return status.state === 'available'
}

export interface ProviderCapabilities {
  /** onLight and onDark are image URLs, such as SVG data URIs. */
  readonly mark:
    | { readonly state: 'available'; readonly kind: 'letter' }
    | {
        readonly state: 'available'
        readonly kind: 'picture'
        readonly onLight: string
        readonly onDark: string
      }
  /** Whether plan mode is a safety gate differs per provider, so each adapter's `note` says so. */
  readonly planMode: CapabilityStatus & {
    /** A finished plan arrives as a record of its own, so its absence means there is none yet. */
    readonly recordsAFinishedPlan?: true
  }
  /** `text` absent with `redacted: true` means it thought and the text was withheld. */
  readonly thinking: CapabilityStatus
  readonly subAgents: CapabilityStatus
  /** One of the two checks compactionOffer makes; the other is the conversation's send facts. */
  readonly requestCompaction: CapabilityStatus
  /** Putting the user's files back the way they were. */
  readonly rewind: CapabilityStatus
  /** Signing in from the app. Codex has a sign-in verb; Claude has nothing to sign in to. */
  readonly signIn: CapabilityStatus & { readonly whileSignedIn?: boolean }
  /** An expired login is renewed by one short message when a conversation starts. */
  readonly loginRenewalMessage: CapabilityStatus
  /** Re-copying the machine credential into the profile. */
  readonly reprovisionAuth: CapabilityStatus
  /**
   * What a profile's folder already holds of a sign-in before anyone presses anything.
   * `absent` here is a claim about what the app writes.
   */
  readonly homeCredential: CapabilityStatus
  /**
   * Claude's `ultracode` setting and Codex's `ultra` reasoning effort stay separate axes.
   * `available` is about the provider: Workflows on the login is unknown before a turn.
   */
  readonly ultracode: CapabilityStatus
  /**
   * The agent's own commands, listed in the palette beside the app's.
   * The `note` carries how the two providers differ.
   */
  readonly agentCommands: CapabilityStatus
  /**
   * Whether the person can send input to a running provider child from the sub-agent viewer. Both
   * providers let the viewer follow a live child; only the direction back differs.
   */
  readonly childInput: CapabilityStatus
  /** Foreground commands; a card shows an `absent` reason when its session cannot read output. */
  readonly commandOutput: CapabilityStatus
  /** Split from {@link commandOutput} because the answers differ. */
  readonly backgroundCommandOutput: CapabilityStatus
  /**
   * What the yolo end of the approvals control does here. Both are `available`;
   * the note says what each mode buys, since `auto` means different things.
   */
  readonly approvals: CapabilityStatus & {
    /** Where an agent in `ask` edits files in its own folders with no card; nowhere if absent. */
    readonly worksInItsFoldersUnasked?: readonly ('mac' | 'windows' | 'server')[]
    /** On Windows, the provider may edit files or run commands unasked, depending on its setup. */
    readonly mayWorkUnaskedOnWindows?: true
  }
  /** Whether a person's registered MCP server can be granted to an identity on this provider. */
  readonly externalMcpServers: CapabilityStatus
  /**
   * Telling the provider who wrote a turn (SessionHandle.send's `origin`).
   * On Claude only the `human` mark has an effect; Codex ignores the origin.
   */
  readonly turnProvenance: CapabilityStatus
  /**
   * Background work wakes the conversation when it ends: a backgrounded command finishing or a
   * scheduled wake-up firing runs the model again with nobody sending a message. Where the provider
   * does not wake the model, a turn that ends over pending background work stalls.
   */
  readonly backgroundWake: CapabilityStatus
}
