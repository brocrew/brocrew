import { transcriptTarget } from '../../shared/transcript-target'
import { LINK_TARGET_LIMIT } from '../../shared/link-resolution'
import { z } from 'zod'
import { workSearchQuery } from '../../shared/work-search'
import type { LibraryQuery } from '../../shared/runtime-ipc-parts/library'
import { filesLibraryRequest } from '../../shared/files-library'
import { teamProfileGraphRequest } from '../../shared/team-profile-graph'
import {
  MAX_BACKGROUND_ID,
  permissionDecisionSchema,
  userInputResponseSchema,
} from '@brobot2/runtime'
import { providerSchema } from '@brobot2/shared'
import {
  PATH_SEGMENT_RULE,
  MAX_MESSAGE_PATH_LENGTH,
  MAX_MESSAGE_PATHS,
  LIBRARY_ARCHIVED,
  LIBRARY_KINDS,
  LIBRARY_ORIGINS,
  LIBRARY_QUERY_MAX,
  isPathSegment,
} from '../../shared/runtime-ipc'
import {
  sessionId,
  requestId,
  messageId,
  profileId,
  launchKey,
  sendShaped,
  goAheadText,
  childMessage,
} from './ipc-input'
import { MAX_PATH_CHARS, PREVIEW_CHARS } from '../../shared/text-budgets'

export function libraryQueryFromCommand(command: LibraryQuery): LibraryQuery {
  const { query, recordId, filters, limit, offset, revealEntryId } = command
  return {
    query,
    recordId,
    filters,
    limit,
    offset,
    ...(revealEntryId === undefined ? {} : { revealEntryId }),
  }
}

/**
 * The conversation half of `runtimeCommandSchema` (assembled in ipc-schemas.ts), kept apart to
 * stay under the file-size limit.
 */
const startChoice = z
  .object({
    connectionId: z.string().trim().min(1),
    model: z.string().trim().min(1).max(120),
    effort: z.string().trim().min(1).max(60).optional(),
  })
  .optional()

export const conversationCommands = [
  z.object({
    kind: z.literal('createSession'),
    provider: providerSchema,
    connectionId: z.string().optional(),
    /** Absent/blank means the profile's own home. */
    cwd: z.string().optional(),
    /** Omitted means `ask`. */
    approvalMode: z.enum(['ask', 'auto']).optional(),
    /**
     * The same `isPathSegment` check `profileHome` uses, so `../…` is refused before anything is
     * provisioned.
     */
    profileId,
    /** Not an enum: effort names are the provider's own and differ by model. */
    reasoningEffort: z.string().min(1).max(60).optional(),
    /** Not a fixed list: model ids are the providers' and change without us. */
    model: z.string().min(1).max(120).optional(),
    planMode: z.boolean().optional(),
    /**
     * Its own setting, not an effort value (claude-runtime sets settings.ultracode).
     * Launch only: setSessionSetting has no body for it.
     */
    ultracode: z.boolean().optional(),
    /** What this window calls this launch, so it can cancel it before the id exists. */
    launchKey: launchKey.optional(),
    /** Only the rule for the last pick reads it: the assistant's start is none. */
    passedOnBy: sessionId.optional(),
    /**
     * `true` answers a launch refusal that has a reason as a `RefusedLaunch` instead of throwing.
     */
    answerARefusal: z.literal(true).optional(),
  }),
  sendShaped('send'),
  // Every send verb comes from `sendShaped`, so the nothing-to-send rule holds on each.
  sendShaped('sendInterrupting'),
  sendShaped('queueMessage'),
  // `safeExtend` keeps the factory's refinement; `extend` refuses a refined object.
  sendShaped('startAndSend').safeExtend({ launchKey: launchKey.optional(), choice: startChoice }),
  // `messageId` is required, so a command without one fails the parse rather than cancelling a
  // message nobody named.
  z.object({ kind: z.literal('cancelQueuedMessage'), sessionId, messageId }),
  z.object({ kind: z.literal('takeBackAndStop'), sessionId, messageId }),
  z.object({
    kind: z.literal('respondPermission'),
    sessionId,
    requestId,
    cardOrdinal: z.number().int().nonnegative().optional(),
    decision: permissionDecisionSchema,
  }),
  z.object({ kind: z.literal('resolveLink'), target: z.string().max(LINK_TARGET_LIMIT) }),
  z.object({
    kind: z.literal('decideMoveRequest'),
    sessionId,
    requestId,
    decision: z.enum(['move', 'here']),
  }),
  z.object({
    kind: z.literal('respondUserInput'),
    sessionId,
    requestId,
    cardOrdinal: z.number().int().nonnegative().optional(),
    response: userInputResponseSchema,
  }),
  z.object({
    kind: z.literal('answerAction'),
    sessionId,
    request: requestId,
    done: z.boolean(),
    note: z.string().max(PREVIEW_CHARS).optional(),
  }),
  z.object({ kind: z.literal('interrupt'), sessionId }),
  z.object({
    kind: z.literal('pause'),
    act: z.enum(['read', 'pause', 'resume', 'stopTurns', 'endProcesses']),
  }),
  z.object({ kind: z.literal('assistant') }),
  z.object({ kind: z.literal('switchAssistant'), on: z.boolean() }),
  z.object({ kind: z.literal('startAssistant') }),
  // The provider's own id, bounded by `MAX_BACKGROUND_ID`, the bound the background-work events
  // that carry it use.
  z.object({
    kind: z.literal('stopBackgroundWork'),
    sessionId,
    id: z.string().min(1).max(MAX_BACKGROUND_ID),
  }),
  z.object({ kind: z.literal('close'), sessionId }),
  z.object({ kind: z.literal('refreshConfig'), sessionId }),
  z.object({ kind: z.literal('compact'), sessionId }),
  // Not optional: "change it to nothing" is not a request.
  z.object({ kind: z.literal('setApprovalMode'), sessionId, mode: z.enum(['ask', 'auto']) }),
  z.object({ kind: z.literal('endPlanMode'), sessionId, text: goAheadText }),
  // An absent `value` asks for the provider's own default, so undoing a choice is possible.
  z.object({
    kind: z.literal('setSessionSetting'),
    sessionId,
    body: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('model'),
        value: z.string().min(1).max(120).optional(),
        effort: z.string().min(1).max(60).optional(),
        connectionId: z.string().min(1).optional(),
      }),
      z.object({ kind: z.literal('reasoningEffort'), value: z.string().min(1).max(60).optional() }),
      // Only `true`: turning plan mode off is `endPlanMode`.
      z.object({ kind: z.literal('planMode'), on: z.literal(true) }),
    ]),
  }),
  z.object({ kind: z.literal('listResumable') }),
  z.object({ kind: z.literal('listUnresumable') }),
  z.object({ kind: z.literal('adoptSessions') }),
  z.object({
    kind: z.literal('exportSession'),
    /**
     * The bundle is written as `<sessionId>.brobot-session.json`, so this id becomes a filename.
     */
    sessionId: z.string().refine(isPathSegment, `must be ${PATH_SEGMENT_RULE}`),
    exportKind: z.enum(['native', 'bundle']),
  }),
  z.object({
    kind: z.literal('importBundleFile'),
    /**
     * A whole path the person typed or picked, so not `isPathSegment`; `readBundleFile` decides
     * whether it may be read.
     */
    path: z.string().min(1).max(MAX_PATH_CHARS),
  }),
  z.object({
    kind: z.literal('resume'),
    sessionId,
    launchKey: launchKey.optional(),
    choice: startChoice,
  }),
  // Who is looking comes from the channel; `claim` only says whether a person pressed.
  z.object({
    kind: z.literal('look'),
    sessionId,
    claim: z.boolean().optional(),
    checkStatus: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal('stopLooking'), sessionId }),
  // Optional on the launches, required here: a cancel with nothing to name is a cancel of whatever
  // happens to be starting, and this window may have two.
  z.object({ kind: z.literal('cancelLaunch'), launchKey }),
  // No parameters: the host answers with the sessions it holds for this window.
  z.object({ kind: z.literal('attachOpen') }),
  // The owner comes from the channel, not the payload.
  z.object({ kind: z.literal('claim'), sessionId }),
  z.object({ kind: z.literal('release'), sessionId }),
  z.object({ kind: z.literal('decisionsForAPerson') }),
  z.object({ kind: z.literal('readLimitsDisplay') }),
  z.object({ kind: z.literal('currentEpoch') }),
  z.object({ kind: z.literal('personsQueue') }),
  z.object({ kind: z.literal('listConversations') }),
  z.object({ kind: z.literal('listRecentConversations') }),
  // The span is not bounded here; main refuses one over `MAX_DIGEST_SPAN_MS` (the activity window
  // read and `digest`).
  z
    .object({
      kind: z.literal('recentActivity'),
      from: z.number().int().nonnegative().safe(),
      to: z.number().int().nonnegative().safe(),
    })
    .strict(),
  z.object({
    kind: z.literal('digest'),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal('listLibrary'),
    /** Bounded because it is matched against every library entry. */
    query: z.string().max(LIBRARY_QUERY_MAX).optional(),
    revealEntryId: z.string().optional(),
    /** Our own row id, matched exactly. */
    recordId: sessionId.optional(),
    /** ANDed with `query` main-side. Shared enums, so a value added to one is not refused here. */
    filters: z
      .object({
        provider: providerSchema.optional(),
        profileId: z.string().optional(),
        origin: z.enum(LIBRARY_ORIGINS).optional(),
        kind: z.enum(LIBRARY_KINDS).optional(),
        notImported: z.boolean().optional(),
        unresumable: z.boolean().optional(),
        behind: z.boolean().optional(),
        offDisk: z.boolean().optional(),
        unreadable: z.boolean().optional(),
        archived: z.enum(LIBRARY_ARCHIVED).optional(),
      })
      .optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  }),
  // Our row id; `importUserHomeSession` below names a provider's session instead.
  z.object({ kind: z.literal('importRecordedSession'), sessionId }),
  z.object({ kind: z.literal('listStarredConversations') }),
  z.object({
    kind: z.literal('setStarredConversation'),
    target: z.union([
      z.object({ recordId: sessionId }),
      z.object({ provider: providerSchema, providerSessionId: z.string().min(1).max(200) }),
    ]),
    starred: z.boolean(),
  }),
  z.object({
    kind: z.literal('importUserHomeSession'),
    provider: providerSchema,
    /** The provider's id, looked up among discovered sessions, not turned into a path. */
    providerSessionId: z.string().min(1).max(200),
  }),
  z.object({ kind: z.literal('rebuildLedger'), sessionId }),
  // No path: main takes it from this app's ledger (`workflowOutputPath`), so this cannot read an
  // arbitrary file.
  z.object({
    kind: z.literal('readWorkflowOutput'),
    sessionId,
    taskId: z.string().min(1).max(200),
  }),
  // An index into what the provider reported, not a path, so only those files can be read.
  z.object({
    kind: z.literal('readInstructionSource'),
    sessionId,
    index: z.number().int().nonnegative().max(1_000),
  }),
  // No path: main looks the target up for the session.
  z.object({
    kind: z.literal('revealPath'),
    sessionId,
    target: z.discriminatedUnion('of', [
      z.object({ of: z.literal('cwd') }),
      z.object({ of: z.literal('home') }),
      z.object({ of: z.literal('config-file'), name: z.string().min(1).max(200) }),
      z.object({
        of: z.literal('instruction-source'),
        index: z.number().int().nonnegative().max(1_000),
      }),
    ]),
  }),
  // By the name the config gave it, not a path.
  z.object({
    kind: z.literal('readConfigFile'),
    sessionId,
    name: z.string().min(1).max(200),
  }),
  // No path or process id: the answer comes from what the adapter holds. `MAX_BACKGROUND_ID`
  // because these are the ids background-work events carry.
  z.object({
    kind: z.literal('readCommandOutput'),
    sessionId,
    toolCallId: z.string().min(1).max(MAX_BACKGROUND_ID),
  }),
  // Same id and bound as `readCommandOutput`.
  z.object({
    kind: z.literal('readToolAnswer'),
    sessionId,
    toolCallId: z.string().min(1).max(MAX_BACKGROUND_ID),
  }),
  // An id in this app's `work_resource` table (`newResourceId`), with no session or path.
  z.object({
    kind: z.literal('readResource'),
    resourceId: z.string().min(1).max(200),
  }),
  // Strict: the preload sends the id alone, so anything else is refused rather than dropped.
  z.strictObject({
    kind: z.literal('drawResource'),
    resourceId: z.string().min(1).max(200),
  }),
  z.strictObject({
    kind: z.literal('revealResource'),
    resourceId: z.string().min(1).max(200),
  }),
  z.strictObject({ kind: z.literal('openDocument'), id: z.string().min(1).max(200) }),
  z.strictObject({ kind: z.literal('documentNow'), id: z.string().min(1).max(200) }),
  z.strictObject({ kind: z.literal('documents') }),
  // Paths as a message wrote them; main resolves each.
  z.strictObject({
    kind: z.literal('resolveMessagePaths'),
    sessionId: sessionId.nullable(),
    texts: z.array(z.string().max(MAX_MESSAGE_PATH_LENGTH)).max(MAX_MESSAGE_PATHS),
  }),
  z.strictObject({
    kind: z.literal('openMessagePath'),
    sessionId: sessionId.nullable(),
    text: z.string().min(1).max(MAX_MESSAGE_PATH_LENGTH),
    panel: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('revealMessagePath'),
    sessionId: sessionId.nullable(),
    text: z.string().min(1).max(MAX_MESSAGE_PATH_LENGTH),
  }),
  // `filesKept` is strict on every arm: an undeclared field, or a second scope's field, is
  // refused, not stripped.
  z.strictObject({
    kind: z.literal('searchWork'),
    conversation: sessionId,
    query: workSearchQuery,
  }),
  z.strictObject({ kind: z.literal('filesLibrary'), request: filesLibraryRequest }),
  z.strictObject({ kind: z.literal('teamProfileGraph'), request: teamProfileGraphRequest }),
  z.discriminatedUnion('scope', [
    z.strictObject({
      kind: z.literal('filesKept'),
      scope: z.literal('tree'),
      conversation: sessionId,
      withAdded: z.literal(true).optional(),
      since: z.string().min(1).max(200).optional(),
    }),
    z.strictObject({
      kind: z.literal('filesKept'),
      scope: z.literal('conversation'),
      conversation: sessionId,
    }),
    z.strictObject({
      kind: z.literal('filesKept'),
      scope: z.literal('piece'),
      piece: z.string().min(1).max(200),
    }),
  ]),
  // The id is checked against this session's ledger before any file is read. A transcript belongs
  // to an agent, a journal or script to the run.
  z.discriminatedUnion('part', [
    z.object({
      kind: z.literal('readChildWork'),
      sessionId,
      part: z.literal('transcript'),
      agentId: z.string().min(1).max(200),
    }),
    z.object({
      kind: z.literal('readChildWork'),
      sessionId,
      part: z.literal('journal'),
      taskId: z.string().min(1).max(200),
    }),
    z.object({
      kind: z.literal('readChildWork'),
      sessionId,
      part: z.literal('script'),
      taskId: z.string().min(1).max(200),
    }),
  ]),
  // `readChildState` is polled while a viewer is open, so it stays a read separate from
  // `sendToChild`.
  z.object({
    kind: z.literal('readChildState'),
    sessionId,
    agentId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal('sendToChild'),
    sessionId,
    agentId: z.string().min(1).max(200),
    text: childMessage,
  }),
  // No cursor: the newest page needs none.
  z.object({ kind: z.literal('latestHistory'), sessionId }),
  z.object({ kind: z.literal('targetHistory'), sessionId, target: transcriptTarget }),
  z.object({
    kind: z.literal('earlierHistory'),
    sessionId,
    /** The ordinal the caller's oldest page begins at. */
    before: z.number().int().min(0),
    turns: z.number().int().min(1).max(100).optional(),
  }),
] as const
