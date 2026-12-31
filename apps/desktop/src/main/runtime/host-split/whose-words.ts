import type { TurnFacts } from '../message-records'
import { type WhoseConversation } from '../agent-directory'
import { aPersonTypedIt, sessionSpeakingAs, type Caller } from '../conversation-caller'
import type { GivenFolder } from '../../../shared/work-folders'
import { agentName } from '../../../shared/runtime-ipc'
import type { AgentIdentity, AgentIdentityName } from '../../../shared/runtime-ipc'
import { formOfName } from '../../../shared/documents'
import { type KeptFile } from '../../../shared/runtime-ipc'
import type { TurnAuthorship } from '../../../shared/human-answer-contracts'
import type { KeptFileRow } from '../../db/session-store'
import { THE_PERSON_AT_A_WINDOW, type TurnOrigin } from '../turn-origin'
import { aPersonsCommand } from '../a-command-goes-as-typed'
import { AN_AGENT_THIS_APP_CANNOT_NAME } from '../reply-rails'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { QueuedMessage } from '../queued-message'

interface WhatTheGateDecided {
  readonly command: ReturnType<typeof aPersonsCommand>
}

/** What a turn gate is asked about: the words, and who they are from. */
interface WhatTheGateIsAsked {
  text: string
  attached: number
  from: TurnOrigin | null
}

const WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS: AgentMessageKind = 'note'

const workFoldersIn = (folders: readonly string[]): { readonly workFolders?: readonly string[] } =>
  folders.length === 0 ? {} : { workFolders: folders }

const grantOf = (
  given: GivenFolder | null | undefined,
): { readonly grant?: string; readonly outputFolder?: string } => ({
  ...(given?.use === 'grant' ? { grant: given.folder } : {}),
  ...(given?.output === true ? { outputFolder: given.folder } : {}),
})

export function whoseWordsTheseAre(
  by: Caller,
  identityOf: (conversation: string) => string | null,
  facts: Pick<
    TurnFacts,
    | 'report'
    | 'carriedFor'
    | 'appNotice'
    | 'answeredQuestion'
    | 'viaAssistant'
    | 'passedOnBy'
    | 'agentsWords'
  > = {},
  /**
   * 🔴 **What the caller said these words are** (687 · `678` H1) — {@link UserTurnEvent.says}.
   *
   * ⛔ **Written only when the caller is an AGENT's conversation** — `sessionSpeakingAs(by)` — so
   * what a window or {@link THE_APP_ITSELF} passes is inert. ⚑ A brief `give_work` sent passes none:
   * it says what it is by the piece it names. ⚠️ **Not `wroteIt`**:
   * a routed question is CARRIED for a child (`carriedFor`) and nobody declared it anything.
   *
   * ⚑ **A parameter and not a {@link TurnFacts} key**, because {@link RuntimeHost.queueMessage}
   * already takes it as its own argument and a second place to state it would be a second
   * spelling; only `queueAs` passes it, to both of its branches.
   */
  says?: AgentMessageKind,
  /**
   * The receiver, when it is the person's assistant: only it reads which words another agent wrote,
   * so only there they are kept. Its own words are not another's.
   */
  theAssistant: string | null = null,
): TurnAuthorship {
  const { report, carriedFor, appNotice, answeredQuestion } = facts
  const wroteIt = carriedFor ?? sessionSpeakingAs(by) ?? undefined
  if (
    report === undefined &&
    wroteIt === undefined &&
    appNotice === undefined &&
    aPersonTypedIt(by)
  )
    return {
      humanInitiated: true,
      ...(facts.viaAssistant && { viaAssistant: true }),
      ...(facts.passedOnBy !== undefined && { passedOnBy: facts.passedOnBy }),
    }
  const named = wroteIt === undefined ? undefined : (identityOf(wroteIt) ?? undefined)
  return {
    attribution: 'app_authored',
    ...(report === undefined ? {} : { work: report }),
    ...(wroteIt === undefined ? {} : { relayedFrom: wroteIt }),
    ...(named === undefined ? {} : { relayedFromProfile: named }),
    ...(appNotice === undefined ? {} : { appNotice }),
    ...(answeredQuestion === undefined ? {} : { answeredQuestion }),
    ...(theAssistant !== null &&
      facts.agentsWords !== undefined && {
        agentsWords: wroteIt === theAssistant ? [] : facts.agentsWords,
      }),
    ...(says === undefined || sessionSpeakingAs(by) === null ? {} : { says }),
  }
}

function theSenderItsAuthorshipNames(
  authorship: TurnAuthorship,
  carriesAPiece: boolean,
  aPersonIsAt: (conversation: string) => boolean,
): TurnOrigin | null {
  if (authorship.movedFrom !== undefined || authorship.attribution === undefined)
    return THE_PERSON_AT_A_WINDOW
  if (authorship.relayedFrom === undefined) return null
  if (authorship.says === undefined && !carriesAPiece) return null
  return {
    who: 'a-caller-with-an-id',
    caller: authorship.relayedFrom,
    profile: authorship.relayedFromProfile ?? null,
    aPersonIsBehindIt: aPersonIsAt(authorship.relayedFrom),
  }
}

function aPersonsOwn(queued: QueuedMessage): boolean {
  return queued.origin?.who === 'a-person'
}

function ownerName(ownerId: string | null): string {
  return ownerId ?? 'nobody — no surface asked for it'
}

export const AN_IDENTITY_THIS_APP_CANNOT_NAME: WhoseConversation = {
  is: 'an-identity-this-app-cannot-name',
}

/**
 * 🔴 **Name the identity a conversation names, and NOTHING otherwise** (610 · HO-092 §2).
 *
 * ## ⛔ A POSITIVE test, and it is the conversation's own field rather than the ledger's
 *
 * ⚠️ **The brief asked for `foundInUserHome` in front of {@link agentName}, and that predicate is
 * the WRONG one here — narrower and wider than the question at once.** ⛔ Narrower: it answers
 * *"was this row swept out of the user's own folder"*, and says nothing about a reservation whose
 * identity has not arrived, which is the other way {@link AgentCard} reaches this function. ⛔
 * Wider: it is a LEDGER read, one per card, and {@link RuntimeHost.agentsVisibleTo} already states
 * its price as *"two ledger reads per slot the caller did not start"*.
 *
 * ⚑ **The renderer's own call site is the derivation, and what it does is NOT restate the
 * predicate.** `conversation-list.ts` drops `foundInUserHome` rows before the fold and says why in as
 * many words: *"The predicate is not restated here — the store computed it and the row carries the
 * answer (`032`)"*, and on its other half, *"Re-checking here would mean `ResumableSessionInfo`
 * carrying a flag whose only true value is unreachable, which is a second answer to a question
 * already settled one process away."*
 *
 * 🔴 **Here the answer is already carried too, by the SLOT.** A swept conversation reaches a slot
 * with `profileId: null` — `resumeSession` reserves it from `find(sessionId)?.profileId ?? null`
 * — and `reopenSession` then refuses it by `row.homeRefusal`, which is
 * `foundInUserHome(row) || restoredFromBundle(row)`. ⚠️ **So the slot field answers a strictly
 * WIDER question than the ledger predicate**, covering the swept row and every other slot that
 * cannot name its identity, and it is the honest bound for a surface that must still LIST the row
 * rather than drop it.
 *
 * ## ⚠️ `null` is TWO facts here and BOTH of them refuse a name
 *
 * ⛔ **{@link profileLabel}'s docblock separates them:** the pre-profiles row's `null` really did
 * run in the default profile, so labelling it is a report; the swept row's `null` is the absence of
 * any profile, so labelling it invents one. ⚑ **At this payload they are one answer**, because the
 * only moment a card carries `null` at all is a RESUME IN FLIGHT — after registration the session
 * carries `row.profileId ?? DEFAULT_PROFILE_ID`, so the pre-profiles row is named from the
 * identity it really ran as. ⚠️ **A card that cannot yet tell the two apart may not pick one**, and
 * this is the arm that says so.
 *
 * @param profile the slug this conversation names, or `null` for a slot that cannot name one.
 * @param roster the identities, or `null` before the read lands and on a host with no database —
 *   {@link agentName}'s own parameter, passed through unchanged.
 */
export function whoseConversationIs(
  profile: string | null,
  roster: readonly AgentIdentityName[] | null,
): WhoseConversation {
  if (profile === null) return AN_IDENTITY_THIS_APP_CANNOT_NAME
  return { is: 'an-identity-this-app-holds', profile, name: agentName(profile, roster) }
}

/**
 * 🔴 **The word a SENTENCE gets for a conversation** (624, `HO-095` §5.3) — the union folded to
 * one string, so a composer can be handed a word instead of a union it would have to branch on.
 *
 * ## ⛔ The whole of it is that the second arm is not the handle
 *
 * ⚠️ **`HO-095` §5.3: *"Task #1 (`task_…`) with `sess_…`. That is Ada. Say Ada."*** ⛔ A
 * repair that named the agent when it could and fell back to `sess_…` when it could not would
 * leave the defect alive on exactly the rows nobody tests. ⚑ {@link AN_AGENT_THIS_APP_CANNOT_NAME}
 * is a CATEGORY, which is `relayed-turn.ts`' `AN_UNNAMED_RELAYER` and `413` §4's surviving clause:
 * *a turn attributed to the app is not a turn attributed to a named agent unless the ledger holds
 * that name.*
 *
 * ⚑ **A free function and not a method**, so both arms are reachable from a test without a store:
 * the arm this app meets least often is the one a private method would leave unmeasured
 * (`a-guard-that-only-a-live-run-can-trip-is-dark-by-default`).
 */
export function nameTheConversation(whose: WhoseConversation): string {
  return whose.is === 'an-identity-this-app-holds' ? whose.name : AN_AGENT_THIS_APP_CANNOT_NAME
}

function keptFileOf(kept: KeptFileRow, roster: readonly AgentIdentity[] | null): KeptFile {
  const { resource, addedByIdentity } = kept
  return {
    ...(kept.group === undefined ? {} : { group: kept.group }),
    ...(kept.mainResult === true ? { mainResult: true as const } : {}),
    resourceId: resource.resource,
    title: resource.title ?? resource.name,
    name: resource.name,
    form: formOfName(resource.name),
    bytes: resource.bytes,
    role: resource.role,
    keptAt: resource.createdAt,
    sha256: resource.sha256,
    addedBy:
      resource.addedBy === null
        ? null
        : {
            conversation: resource.addedBy,
            name: nameTheConversation(whoseConversationIs(addedByIdentity, roster)),
            identity: addedByIdentity,
          },
    piece: resource.piece,
    label: kept.label,
    pieceTitle: kept.pieceTitle,
  }
}

export {
  aPersonsOwn,
  grantOf,
  keptFileOf,
  ownerName,
  theSenderItsAuthorshipNames,
  WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
  type WhatTheGateDecided,
  type WhatTheGateIsAsked,
  workFoldersIn,
}
