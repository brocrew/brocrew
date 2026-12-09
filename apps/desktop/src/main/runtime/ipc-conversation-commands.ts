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

/** Spread into `runtimeCommandSchema` (ipc-schemas.ts). */
export const conversationCommands = [
  z.object({
    kind: z.literal('createSession'),
    provider: providerSchema,
    connectionId: z.string().optional(),
    /** Absent/blank means the profile's own home. */
    cwd: z.string().optional(),
    /** Omitted means `ask`. */
    approvalMode: z.enum(['ask', 'auto']).optional(),
    /** Becomes a folder name, so `../…` is refused here. */
    profileId,
    /** Shape only: which efforts a model accepts is the provider's to say. */
    reasoningEffort: z.string().min(1).max(60).optional(),
    /** Shape only: model ids are the providers' own and change without us. */
    model: z.string().min(1).max(120).optional(),
    planMode: z.boolean().optional(),
    /**
     * Its own provider setting, not an effort value.
     * Launch only: `setSessionSetting` has no body for it.
     */
    ultracode: z.boolean().optional(),
    /** Lets this window cancel the launch before the session id exists. */
    launchKey: launchKey.optional(),
    /**
     * `true` asks for a refusal with a known reason to come back as `RefusedLaunch`
     * instead of thrown.
     */
    answerARefusal: z.literal(true).optional(),
  }),
  sendShaped('send'),
  // Built by `sendShaped`, so every send verb holds one rule.
  sendShaped('sendInterrupting'),
  sendShaped('queueMessage'),
  // `safeExtend` keeps the factory's refinement; `extend` refuses a refined object.
  sendShaped('startAndSend').safeExtend({ launchKey: launchKey.optional() }),
  // Required: a cancel names the message it takes back.
  z.object({ kind: z.literal('cancelQueuedMessage'), sessionId, messageId }),
  z.object({ kind: z.literal('takeBackAndStop'), sessionId, messageId }),
  z.object({
    kind: z.literal('respondPermission'),
    sessionId,
    requestId,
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
  // Same bound as the background-work events that publish these ids.
  z.object({
    kind: z.literal('stopBackgroundWork'),
    sessionId,
    id: z.string().min(1).max(MAX_BACKGROUND_ID),
  }),
  z.object({ kind: z.literal('close'), sessionId }),
  z.object({ kind: z.literal('refreshConfig'), sessionId }),
  z.object({ kind: z.literal('compact'), sessionId }),
  z.object({ kind: z.literal('setApprovalMode'), sessionId, mode: z.enum(['ask', 'auto']) }),
  z.object({ kind: z.literal('endPlanMode'), sessionId, text: goAheadText }),
  // An absent `value` asks for the provider's default.
  z.object({
    kind: z.literal('setSessionSetting'),
    sessionId,
    body: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('model'),
        value: z.string().min(1).max(120).optional(),
        connectionId: z.string().min(1).optional(),
      }),
      z.object({ kind: z.literal('reasoningEffort'), value: z.string().min(1).max(60).optional() }),
      // Only `true`: plan mode ends through `endPlanMode`.
      z.object({ kind: z.literal('planMode'), on: z.literal(true) }),
    ]),
  }),
  z.object({ kind: z.literal('listResumable') }),
  z.object({ kind: z.literal('listUnresumable') }),
  z.object({ kind: z.literal('adoptSessions') }),
  z.object({
    kind: z.literal('exportSession'),
    /**
     * Becomes a filename (`<sessionId>.brobot-session.json`), so it holds to the
     * path-segment rule.
     */
    sessionId: z.string().refine(isPathSegment, `must be ${PATH_SEGMENT_RULE}`),
    exportKind: z.enum(['native', 'bundle']),
  }),
  z.object({
    kind: z.literal('importBundleFile'),
    /** A whole path, not a segment; `readBundleFile` decides whether it may be read. */
    path: z.string().min(1).max(MAX_PATH_CHARS),
  }),
  z.object({ kind: z.literal('resume'), sessionId, launchKey: launchKey.optional() }),
  // The viewer comes from the channel; `claim` says whether a person pressed.
  z.object({ kind: z.literal('look'), sessionId, claim: z.boolean().optional() }),
  z.object({ kind: z.literal('stopLooking'), sessionId }),
  // Optional on the launches, required here: a cancel with nothing to name is a cancel of whatever
  // happens to be starting, and this window may have two.
  z.object({ kind: z.literal('cancelLaunch'), launchKey }),
  // No parameters: the host answers with everything it holds for this window.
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
  // The digest span is bounded host-side by `MAX_DIGEST_SPAN_MS`, not here.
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
    /** An exact match on our `provider_session` row id, unlike `query`. */
    recordId: sessionId.optional(),
    /**
     * Shared vocabularies, not inline enums, so a value added to the shared union
     * is not refused here.
     */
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
    /** A page, not a corpus. Capped here as well as defaulted host-side — the wire is the boundary. */
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  }),
  // Our own row id, unlike `importUserHomeSession` below, which takes the provider's id.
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
    /** Looked up among the sessions discovery found, never turned into a path. */
    providerSessionId: z.string().min(1).max(200),
  }),
  z.object({ kind: z.literal('rebuildLedger'), sessionId }),
  // No path: the host takes the output path from the ledger.
  z.object({
    kind: z.literal('readWorkflowOutput'),
    sessionId,
    taskId: z.string().min(1).max(200),
  }),
  // An index into the files the provider reported, not a path.
  z.object({
    kind: z.literal('readInstructionSource'),
    sessionId,
    index: z.number().int().nonnegative().max(1_000),
  }),
  // No path: main looks the target up from the session.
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
  // By the config's name for the file, not a path.
  z.object({
    kind: z.literal('readConfigFile'),
    sessionId,
    name: z.string().min(1).max(200),
  }),
  // Bounded by `MAX_BACKGROUND_ID`, the bound the background-work events put on these ids.
  z.object({
    kind: z.literal('readCommandOutput'),
    sessionId,
    toolCallId: z.string().min(1).max(MAX_BACKGROUND_ID),
  }),
  z.object({
    kind: z.literal('readToolAnswer'),
    sessionId,
    toolCallId: z.string().min(1).max(MAX_BACKGROUND_ID),
  }),
  // No session and no path: the id names a `work_resource` row the app minted.
  z.object({
    kind: z.literal('readResource'),
    resourceId: z.string().min(1).max(200),
  }),
  // Strict: the preload sends the id alone, so any other field is refused.
  z.strictObject({
    kind: z.literal('drawResource'),
    resourceId: z.string().min(1).max(200),
  }),
  z.strictObject({
    kind: z.literal('revealResource'),
    resourceId: z.string().min(1).max(200),
  }),
  z.strictObject({
    kind: z.literal('resolveMessagePaths'),
    sessionId: sessionId.nullable(),
    texts: z.array(z.string().max(MAX_MESSAGE_PATH_LENGTH)).max(MAX_MESSAGE_PATHS),
  }),
  z.strictObject({
    kind: z.literal('openMessagePath'),
    sessionId: sessionId.nullable(),
    text: z.string().min(1).max(MAX_MESSAGE_PATH_LENGTH),
  }),
  z.strictObject({
    kind: z.literal('revealMessagePath'),
    sessionId: sessionId.nullable(),
    text: z.string().min(1).max(MAX_MESSAGE_PATH_LENGTH),
  }),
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
  // A transcript is addressed by its agent; a journal and a script by the run's task.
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
  // No cursor at all: "the newest" is not a position anyone has to know, and taking one would
  // let a caller ask for the newest page ending somewhere that is not the end.
  z.object({ kind: z.literal('latestHistory'), sessionId }),
  z.object({
    kind: z.literal('earlierHistory'),
    sessionId,
    before: z.number().int().min(0),
    /** Capped here as well as defaulted host-side. */
    turns: z.number().int().min(1).max(100).optional(),
  }),
] as const
