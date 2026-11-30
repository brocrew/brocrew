/**
 * ⛔ **What the composer says when it cannot send, and which message payloads never reach the host.**
 *
 * The host stays the authority on every send: a refusal this window did not predict reaches the
 * person in words, with the message handed back. The wire table below is asserted against the real
 * schema (`send-refusals.test.ts`).
 */

/**
 * ⛔ **What the composer says when the machine sign-in has moved on.**
 *
 * ## The sentence
 *
 * ⚠️ **Not the host's exception text, and not the bar's.** A main-process error forwarded verbatim
 * is not words for a person; and copying the bar would render one refusal twice, since the bar is
 * on screen at the same time by construction — this is only ever set while `signInSuperseded` is
 * true, which is the bar's own `v-if`.
 *
 * So the division of labour is the one the launcher's folder refusal uses, and the words follow it:
 * the BAR says what happened, what reopening costs and carries the button; this says why the
 * control under your pointer is dark and points at that button. Two sentences about one state,
 * neither of them a copy of the other.
 *
 * ⚑ **It names a remedy that is guaranteed to be on screen**: a disabled control must say what
 * would let it, and the thing it names must be reachable. `send-gate.dom.test.ts` asserts the
 * Reopen button is rendered wherever this sentence is.
 */
export const SIGN_IN_SUPERSEDED_BLOCK =
  'No message can go out on the sign-in this conversation is holding — reopen it on the current one, above.'

/**
 * ⛔ **What the composer says while this conversation is being closed.**
 *
 * ⚑ **The same gap as the sign-in one, one fact over.** The pane reads `record.phase` — it feeds
 * the header plate, which draws **closing** — and Send must not stay lit beside it. The window is
 * not a flicker: `close()` marks the phase before the IPC call, and teardown drains and archives
 * behind it.
 *
 * ⚠️ **It names no remedy, and that is correct rather than a shortfall.** A disabled control is only
 * honest when the later is reachable — and here there is genuinely no later for THIS conversation's
 * composer: it is going away, by a gesture the user just made. So the sentence says what is
 * happening and where the words will be instead, which is the only true thing to say. ⚑ **D-017b ·
 * and it names no process fact** (`05` rule 5): the close is a change the conversation is taking
 * up, and a message after it continues the conversation.
 */
export const CLOSING_BLOCK =
  'Wait a moment — this conversation is taking up the change. What you typed stays here.'

/**
 * # ⛔ The layer above the gates — what will never ARRIVE
 *
 * ## What this table is about
 *
 * A payload that fails `runtimeCommandSchema`'s zod parse in `ipc.ts` (*"invalid runtime command:
 * text: Too small…"*) is not a throw in the host: it is refused one layer ABOVE every gate, so this
 * table answers *"what will never arrive?"*
 *
 * ## What "the composer cannot build it" means, and why every row says it
 *
 * ⛔ **This table is about payloads, not about states.** A row is `reachable` when a person, using
 * the app as it ships, can produce a payload the schema rejects. ⚠️ **There are none** — and that
 * emptiness is the property worth keeping, not a reason to skip the table.
 * `send-refusals.test.ts` drives every `probe` below through the REAL `runtimeCommandSchema`, so a
 * row cannot describe a rule that no longer exists.
 *
 * ## ⚑ Where an attachment-only send falls
 *
 * Not on the `before` / `first-press` / `never` line: **it is not a refusal at all**, because an
 * attachment can BE the content. The host's `nothing-to-send` rule is the CONTENT rule — the one an
 * attachment satisfies — held in the host so a main-process caller cannot skip it.
 */
type WireVerdict =
  /** No gesture in the app can produce a payload that breaks this rule. */
  | 'composer-cannot'
  /** A person can build one, so the schema's words can reach a screen. */
  | 'reachable'

/**
 * ⛔ **The commands that carry a message.**
 *
 * `endPlanMode` reaches `session.handle.send` and writes a `user_turn` exactly as the send verbs
 * do, even though its button only ever sends a constant. ⚠️ **Rows are per-VERB** because the verbs
 * do not share a shape: the go-ahead takes no attachments at all, so an attachment rule would be
 * tested against a command that strips the field and would silently pass.
 */
export type WireVerb =
  | 'send'
  | 'sendInterrupting'
  | 'queueMessage'
  | 'endPlanMode'
  // ⛔ The one that does not reach `session.handle.send` at all: it addresses a CHILD of the
  // session, through `handle.childInput`, and starts a turn in a conversation this window is only
  // watching. It is here because it carries a message a person types, and every rule on that
  // message has to be classified somewhere a reader will find it.
  | 'sendToChild'
  // 🔴 A first message to a conversation the quit left open and the start it causes, in one act.
  // ⚑ Built by `sendShaped` like the three, so it holds their rules by construction — and is listed
  // with them so every row that says so is PROBED on it.
  | 'startAndSend'

/** The four that are built by one factory, and therefore cannot hold a rule one at a time. */
export const SEND_VERBS: readonly WireVerb[] = [
  'send',
  'sendInterrupting',
  'queueMessage',
  'startAndSend',
]

/** All six, for the declarations they share. */
export const ALL_VERBS: readonly WireVerb[] = [...SEND_VERBS, 'endPlanMode', 'sendToChild']

export interface WireRefusal {
  /** The field the rule is on, as the schema spells it. */
  readonly field: string
  /** The constraint, in the schema's own terms. */
  readonly rule: string
  /**
   * ⛔ **Which commands this rule is ON.** The test drives the probe through each of them, so a
   * row cannot claim ground the schema does not hold — and a rule that applies to three of the four
   * says so instead of leaving the fourth unmeasured.
   */
  readonly verbs: readonly WireVerb[]
  /**
   * A payload that BREAKS this rule, minus its `kind` and `sessionId` — `send-refusals.test.ts`
   * sends it through the real schema, so a row describing a rule that has been removed turns red
   * rather than lingering as prose.
   */
  readonly probe: Record<string, unknown>
  /** What in the renderer makes a person unable to build that payload — or why nothing does. */
  readonly composerHolds: string
  readonly verdict: WireVerdict
}

/** One valid attachment, so a probe can break exactly one field of one. */
const A_PATH = { path: '/work/alpha/notes.md', kind: 'file', outsideCwd: false }

/**
 * ⚠️ **THIRTEEN rows** — one per constraint on the six declarations a message-carrying command is
 * built from (`sessionId` ×2, `attachments` ×6, the refine inside `sendShaped`, `goAheadText`,
 * `childMessage`, and `launchKey` ×2, which `startAndSend` carries beside its message).
 */
export const WIRE_REFUSALS: readonly WireRefusal[] = [
  {
    field: 'sessionId',
    rule: 'min(1)',
    // Shared by every verb here: `sessionId` is one declaration, used by every command on this wire.
    verbs: ALL_VERBS,
    probe: { sessionId: '', text: 'hello' },
    composerHolds:
      'The id is the host’s own, handed back by `createSession`/`resume` and held in the record the ' +
      'pane is mounted on. A composer with no record does not render (`RuntimeScreen` mounts on ' +
      '`active?.meta`), so there is no press that could carry a blank one.',
    verdict: 'composer-cannot',
  },
  {
    field: 'sessionId',
    rule: 'max(200)',
    verbs: ALL_VERBS,
    probe: { sessionId: 's'.repeat(201), text: 'hello' },
    composerHolds:
      'Same: `newSessionId()` writes `sess_<uuid>`, and nothing in the renderer edits it.',
    verdict: 'composer-cannot',
  },
  {
    field: 'text',
    rule: 'refine(hasSomethingToSend)',
    verbs: SEND_VERBS,
    probe: { text: '   ' },
    composerHolds:
      '⛔ **The SAME function** (221 §1). `canSend` calls `hasSomethingToSend(text, attached)` and ' +
      'so does the schema, so the button is dark for exactly the payloads the wire refuses. This ' +
      'row is the defect 220 reported, from the other side: it used to be `min(1)` here and ' +
      '`text.trim() !== "" || attached > 0` there, and they disagreed about a message that is ' +
      'nothing but an attachment.',
    verdict: 'composer-cannot',
  },
  {
    field: 'attachments',
    rule: 'max(MAX_HANDED_PATHS)',
    verbs: SEND_VERBS,
    probe: { text: 'here', attachments: Array.from({ length: 11 }, () => A_PATH) },
    composerHolds:
      '`PromptComposer.stage` stops at the ceiling and says so out loud (216) — *"one message can ' +
      'carry 10 attachments — the rest were not added"* — rather than silently keeping the first ' +
      'ten. `classifyDroppedPaths` and `captionHandedPaths` bound their own reads at the same number.',
    verdict: 'composer-cannot',
  },
  {
    field: 'attachments[].path',
    rule: 'min(1)',
    verbs: SEND_VERBS,
    probe: { text: 'here', attachments: [{ ...A_PATH, path: '' }] },
    composerHolds:
      'A staged path is whatever `classifyHandedPath` returned, and it returns one only for ' +
      'something it has stat’d. The empty string is dropped before classification by both entry ' +
      'points (`classifyDroppedPaths`, `captionHandedPaths`).',
    verdict: 'composer-cannot',
  },
  {
    field: 'attachments[].path',
    rule: 'max(MAX_PATH_CHARS)',
    verbs: SEND_VERBS,
    probe: { text: 'here', attachments: [{ ...A_PATH, path: `/${'a'.repeat(4096)}` }] },
    composerHolds:
      'Both entry points drop a string past the ceiling before it can be staged — bounded there ' +
      'rather than in the `ipcMain.handle` callback precisely so a test can reach the rule (216 M55).',
    verdict: 'composer-cannot',
  },
  {
    field: 'attachments[].path',
    rule: 'refine(isAbsolute)',
    verbs: SEND_VERBS,
    probe: { text: 'here', attachments: [{ ...A_PATH, path: 'notes.md' }] },
    composerHolds:
      '⚑ **Two answers, deliberately.** `classifyHandedPath` refuses a relative path by name rather ' +
      'than resolving it against main’s own `process.cwd()`, and the schema refuses it again at the ' +
      'door — because the door is where a renderer’s claim stops being taken at face value.',
    verdict: 'composer-cannot',
  },
  {
    field: 'attachments[].kind',
    rule: "enum(['file','directory'])",
    verbs: SEND_VERBS,
    probe: { text: 'here', attachments: [{ ...A_PATH, kind: 'socket' }] },
    composerHolds:
      'A caption main wrote a moment ago (216 §3) and the renderer only carries back — so the enum ' +
      'is the whole of what this field needs on the WIRE. ⚠️ **What it is not, since 232 §1, is ' +
      '“thrown away”**: `recheckHandedPaths` asks the filesystem again AND compares, so a `kind` ' +
      'that no longer matches refuses the send rather than being silently corrected.',
    verdict: 'composer-cannot',
  },
  {
    field: 'text (endPlanMode)',
    rule: 'refine(hasSomethingToSend)',
    verbs: ['endPlanMode'],
    probe: { text: '   ' },
    composerHolds:
      '⛔ **The fourth message-carrying verb, censused since 234 §3** (from `228` M3). It held ' +
      '`min(1)` — the rule `221` §1 removed from the other three — so a whitespace-only go-ahead ' +
      'was an accepted command: the host left plan mode durably and then recorded a turn made of ' +
      'spaces. ⚑ `plan-mode.ts` composes a fixed `GO_AHEAD_MESSAGE`, or the button sends no `text` ' +
      'at all for the LEAVE, so no gesture builds one — but that is why it went unnoticed, not why ' +
      'it was safe.',
    verdict: 'composer-cannot',
  },
  {
    field: 'attachments[].outsideCwd',
    rule: 'boolean()',
    verbs: SEND_VERBS,
    probe: { text: 'here', attachments: [{ ...A_PATH, outsideCwd: 'yes' }] },
    composerHolds:
      'The other half of the same caption, and the half that IS still thrown away — main decided ' +
      'it, the renderer only carried it back, and `recheckHandedPaths` decides it again before the ' +
      'turn goes out (232 §1: it is a fact about a folder, not about the thing chosen).',
    verdict: 'composer-cannot',
  },
  {
    field: 'text (sendToChild)',
    rule: 'refine(hasSomethingToSend)',
    verbs: ['sendToChild'],
    probe: { text: '   ' },
    composerHolds:
      '⛔ **The same function again, and this composer is the first one outside a session** (296). ' +
      '`ChildWorkViewer`’s Send button is disabled while `draft.trim()` is empty, so the wire ' +
      'refuses exactly the payload the button declines to offer — 221 §1’s rule, in the one place ' +
      'it had not yet been applied. ⚠️ **No attachment rules ride with it**, because a child runs ' +
      'in its own working directory and nothing in this app has classified that one: the whole ' +
      'handed-path apparatus is about the cwd THIS session opened.',
    verdict: 'composer-cannot',
  },
  {
    field: 'launchKey (startAndSend)',
    rule: 'min(1)',
    verbs: ['startAndSend'],
    probe: { text: 'hello', launchKey: '' },
    composerHolds:
      '🔴 **735 · the name a window gives its own wait**, shared with `resume` and `createSession`: ' +
      'the store mints it with `nextLaunchKey()` inside `forLaunch`, for every gesture a Cancel can ' +
      'reach, and nothing types it. ⚑ Since D-017b a message from a recorded conversation’s view is ' +
      'its caller (`store.startAndSend`), under the conversation’s own gesture, as `resume` is.',
    verdict: 'composer-cannot',
  },
  {
    field: 'launchKey (startAndSend)',
    rule: 'max(200)',
    verbs: ['startAndSend'],
    probe: { text: 'hello', launchKey: 'k'.repeat(201) },
    composerHolds:
      'Same: `nextLaunchKey()` writes a short counter-based key, far below the bound, and nothing ' +
      'in the renderer edits it.',
    verdict: 'composer-cannot',
  },
]
