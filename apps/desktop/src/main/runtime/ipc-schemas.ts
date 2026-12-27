import { resolveProviderLaunchSchema } from '../models/launch-schema'
import { SkillsRequest } from '../../shared/skills-window'
import { FOREST_PAGE, FOREST_WINDOWS } from '../../shared/the-whole-forest'
import { WORK_UNDER_PAGE } from '../../shared/work-under'
import { z } from 'zod'
import { CONVERSATION_IDENTITY_BATCH_SIZE } from '../../shared/conversation-title'
import { HELD_MESSAGES_PER_READ } from '../../shared/held-messages'
import { ALL_TASKS_FILTERS } from '../../shared/conversation-task-page'
import { MAX_SETTINGS_BYTES } from '@brobot2/runtime'
import { providerSchema } from '@brobot2/shared'
import { type RuntimeCommand } from '../../shared/runtime-ipc'
import { MEMORY_EDIT } from '../../shared/agent-memory'
import { OWN_NOTE_TITLE_PROBLEM, OWN_NOTES_REASON_PROBLEM } from '../../shared/own-notes'
import {
  sessionId,
  deletePartId,
  profileId,
  aModelsName,
  agentSlug,
  agentDisplayName,
  ownInstructions,
  ownNotesText,
  ownNotesVersion,
  memoryText,
  externalMcpServerName,
  externalMcpUrl,
  externalMcpServerId,
} from './ipc-input'
import { conversationCommands } from './ipc-conversation-commands'

const connectionFields = z.record(z.string(), z.string().max(4096))

export const runtimeCommandSchema = z.discriminatedUnion('kind', [
  ...conversationCommands,
  z.object({ kind: z.literal('capabilities') }),
  z.object({ kind: z.literal('providerCatalogue') }),
  z.object({ kind: z.literal('providerConnections') }),
  z.object({ kind: z.literal('connectionKinds'), provider: providerSchema }).strict(),
  z.object({ kind: z.literal('connectionViews'), provider: providerSchema.optional() }).strict(),
  z
    .object({
      kind: z.literal('updateProviderConnection'),
      provider: providerSchema,
      connectionId: z.string().min(1),
      name: z.string(),
      description: z.string().nullable(),
      fields: connectionFields.optional(),
      anyway: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('addProviderConnection'),
      provider: providerSchema,
      name: z.string().max(200),
      kindId: z.string().min(1).max(200),
      fields: connectionFields,
    })
    .strict(),
  z
    .object({
      kind: z.literal('addServerConnection'),
      provider: providerSchema,
      name: z.string().max(200),
      host: z.string().max(255),
    })
    .strict(),
  z
    .object({
      kind: z.literal('removeProviderConnection'),
      provider: providerSchema,
      connectionId: z.string().min(1),
    })
    .strict(),
  z.object({ kind: z.literal('profiles') }),
  /** profileId becomes a directory name under provider-homes, so it is held to isPathSegment. */
  z.object({
    kind: z.literal('checkProviderAuth'),
    provider: providerSchema,
    profileId,
    connectionId: z.string().min(1).optional(),
    probe: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('reprovisionProviderHomes'),
    provider: providerSchema,
    statusOnly: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('reprovisionProviderAuth'),
    provider: providerSchema,
    profileId,
    connectionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('signInProvider'),
    provider: providerSchema,
    profileId,
    connectionId: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal('cancelProviderSignIn'), provider: providerSchema, profileId }),
  z.object({ kind: z.literal('workGivenBy'), sessionId }),
  z.object({ kind: z.literal('whoCalledWhom'), sessionId }),
  z.object({
    kind: z.literal('whatBecameOfHeldMessages'),
    messages: z
      .array(z.object({ to: sessionId, messageId: z.string().min(1).max(200) }))
      .max(HELD_MESSAGES_PER_READ),
  }),
  z.object({ kind: z.literal('readWorkspace') }),
  z.object({ kind: z.literal('readScheduledWork') }),
  z.object({
    kind: z.literal('cancelScheduledWork'),
    id: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal('dismissScheduledReminder'),
    id: z.string().min(1),
    dueAt: z.number().int(),
  }),
  z.object({
    kind: z.literal('claimScheduledReminderToast'),
    id: z.string().min(1),
    dueAt: z.number().int(),
  }),
  z.object({ kind: z.literal('whatIsBeingDone') }),
  z.object({ kind: z.literal('whatEachConversationIsWaitingOn') }),
  z.object({
    kind: z.literal('forestReading'),
    scope: z.discriminatedUnion('is', [
      z.object({ is: z.literal('the-workspace'), window: z.enum(FOREST_WINDOWS) }),
      z.object({
        is: z.literal('the-tree-of'),
        conversation: sessionId,
        window: z.enum(FOREST_WINDOWS).optional(),
      }),
    ]),
  }),
  z.object({
    kind: z.literal('forestNodes'),
    drawn: z.array(sessionId),
    conversations: z.array(sessionId).min(1).max(FOREST_PAGE),
  }),
  z.strictObject({
    kind: z.literal('workUnder'),
    level: z.enum(['under', 'held-by']),
    of: z.string().min(1).max(512),
    list: z.enum(['open', 'ended']),
    past: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(WORK_UNDER_PAGE),
  }),
  z.object({ kind: z.literal('processMemory') }),
  z.strictObject({ kind: z.literal('skills'), request: SkillsRequest }),
  z.strictObject({ kind: z.literal('agentIdentities') }),
  /**
   * name and url are length-bound only; the host judges them (externalMcpNameRefusal,
   * externalMcpUrlRefusal) and asks the server what it offers.
   */
  z.object({
    kind: z.literal('registerExternalMcpServer'),
    name: externalMcpServerName,
    url: externalMcpUrl,
    /**
     * An enum, so an unknown word refuses the command; a stored row's fold
     * (foldExternalMcpReach) would read it as restricted instead.
     */
    reach: z.enum(['everyone', 'restricted']),
  }),
  z.object({ kind: z.literal('removeExternalMcpServer'), serverId: externalMcpServerId }),
  /** Null hands the identity back to the app's fallback provider. */
  z.object({
    kind: z.literal('setAgentProvider'),
    profileId: profileId.unwrap(),
    provider: providerSchema.nullable(),
  }),
  /** Null clears the name. */
  z.object({
    kind: z.literal('setAgentDisplayName'),
    profileId: profileId.unwrap(),
    displayName: agentDisplayName.nullable(),
  }),
  z.object({ kind: z.literal('readConversationIdentity'), sessionId }),
  z.object({
    kind: z.literal('readConversationIdentities'),
    sessionIds: z.array(sessionId).max(CONVERSATION_IDENTITY_BATCH_SIZE),
  }),
  z.object({
    kind: z.literal('readConversationTasks'),
    sessionId,
    cursor: z.string().max(2048).optional(),
  }),
  z.object({
    kind: z.literal('readAllConversationTasks'),
    sessionId,
    filter: z.enum(ALL_TASKS_FILTERS),
    text: z.string().optional(),
    cursor: z.string().optional(),
  }),
  z.object({
    kind: z.literal('readConversationTitleHistory'),
    sessionId,
    before: z
      .object({ generation: z.int().nonnegative(), ordinal: z.int().nonnegative() })
      .optional(),
  }),
  z.object({
    kind: z.literal('renameConversation'),
    conversation: z.string(),
    title: z.string(),
  }),
  z.object({
    kind: z.literal('setCurrentRules'),
    conversation: z.string(),
    text: z.string(),
  }),
  z.object({
    kind: z.literal('takeBackWork'),
    piece: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal('closeWork'),
    piece: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal('modelList'),
    provider: providerSchema,
    profileId,
    connectionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('providerLaunchChoices'),
    provider: providerSchema,
    profileId,
    connectionId: z.string().min(1).optional(),
  }),
  resolveProviderLaunchSchema(profileId),
  z.object({ kind: z.literal('addHandAddedModel'), provider: providerSchema, model: aModelsName }),
  z.object({
    kind: z.literal('deleteHandAddedModel'),
    provider: providerSchema,
    model: aModelsName,
  }),
  z.object({
    kind: z.literal('apiKeyStatus'),
    provider: providerSchema,
    connectionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('setApiKey'),
    provider: providerSchema,
    key: z.string().max(4096),
    connectionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('removeApiKey'),
    provider: providerSchema,
    connectionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('checkApiKey'),
    provider: providerSchema,
    connectionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('providerVersions'),
    tryStarting: z
      .object({ provider: providerSchema, connectionId: z.string().min(1).optional() })
      .optional(),
  }),
  z.object({ kind: z.literal('providerSetup') }),
  z.object({ kind: z.literal('providerUsage') }),
  z.object({ kind: z.literal('keptOnThePreviousAccount') }),
  z.object({ kind: z.literal('moveToTheCurrentAccount'), connectionId: z.string().min(1) }),
  z.object({ kind: z.literal('providerResources') }),
  z.object({ kind: z.literal('keptRules'), connectionId: z.string().min(1).optional() }),
  z.object({
    kind: z.literal('removeKeptRule'),
    provider: providerSchema,
    file: z.string().max(4096),
    // ⚑ A rule as long as the settings file that keeps it can be, so any listed rule can be removed.
    kept: z.string().max(MAX_SETTINGS_BYTES),
    connectionId: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal('removeAgent'), profileId: profileId.unwrap() }),
  z.object({ kind: z.literal('archiveConversation'), sessionId }),
  z.object({ kind: z.literal('restoreConversation'), sessionId }),
  z.object({ kind: z.literal('checkDeleteConversation'), sessionId }),
  z.object({
    kind: z.literal('deleteConversation'),
    sessionId,
    parts: z.array(deletePartId).max(1000),
  }),
  /**
   * No minimum: empty text is a save that clears the rules. broughtBack is the earlier
   * version being restored (the column CHECK starts at 1).
   */
  z.object({
    kind: z.literal('instructAgent'),
    baseline: z.object({ expectedVersion: z.number().int().min(0) }).optional(),
    profileId: profileId.unwrap(),
    text: ownInstructions,
    broughtBack: z.number().int().min(1).optional(),
  }),
  z.object({ kind: z.literal('agentInstructions'), profileId: profileId.unwrap() }),
  z
    .object({
      kind: z.literal('agentMethods'),
      profileId: profileId.unwrap(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('agentMethodBody'),
      profileId: profileId.unwrap(),
      key: z.string().min(1).max(1024),
    })
    .strict(),
  z
    .object({
      kind: z.literal('agentMethodChanges'),
      profileId: profileId.unwrap(),
      offset: z.number().int().min(0).max(1_000_000).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('removeAgentMethod'),
      profileId: profileId.unwrap(),
      selection: z
        .object({
          key: z.string().min(1).max(1024),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('undoAgentMethod'),
      profileId: profileId.unwrap(),
      changeId: z.string().min(1).max(1024),
    })
    .strict(),
  z
    .object({
      kind: z.literal('checkInterruptedAgentMethods'),
      profileId: profileId.unwrap(),
    })
    .strict(),
  z.object({ kind: z.literal('agentOwnNotes'), profileId: profileId.unwrap() }).strict(),
  z.object({ kind: z.literal('agentOwnNotesUnread'), profileId: profileId.unwrap() }).strict(),
  z
    .object({
      kind: z.literal('saveOwnNotes'),
      profileId: profileId.unwrap(),
      expectedVersion: ownNotesVersion,
      noteId: z.string().min(1).nullable(),
      title: ownNotesText.refine((value) => value.trim() !== '', OWN_NOTE_TITLE_PROBLEM),
      text: ownNotesText.nullable(),
      why: ownNotesText.refine((value) => value.trim() !== '', OWN_NOTES_REASON_PROBLEM),
    })
    .strict(),
  z
    .object({
      kind: z.literal('undoOwnNotes'),
      profileId: profileId.unwrap(),
      // Zero is the empty-page baseline; the host returns no change for it.
      expectedVersion: ownNotesVersion,
    })
    .strict(),
  z
    .object({
      kind: z.literal('markOwnNotesSeen'),
      profileId: profileId.unwrap(),
      throughVersion: ownNotesVersion,
    })
    .strict(),
  z.object({ kind: z.literal('agentRulesUnread'), profileId: profileId.unwrap() }),
  z.object({
    kind: z.literal('undoAgentRules'),
    profileId: profileId.unwrap(),
    expectedVersion: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal('markAgentRulesSeen'),
    profileId: profileId.unwrap(),
    throughVersion: z.number().int().min(0),
  }),
  z.object({
    kind: z.literal('agentMemory'),
    profileId: profileId.unwrap(),
    after: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  z.object({ kind: z.literal('whatThisAgentWasGiven'), sessionId }),
  z.object({
    kind: z.literal('whatTheModelGot'),
    sessionId,
    ordinal: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }),
  /**
   * entry is matched against the store's own entries (selectedMemory); one that matches
   * none is refused.
   */
  z
    .object({
      kind: z.literal('amendAgentMemory'),
      profileId: profileId.unwrap(),
      provider: providerSchema,
      entry: z.string().min(1).max(4096),
      act: z.enum([...MEMORY_EDIT]),
      text: memoryText,
    })
    .strict(),
  z
    .object({
      kind: z.literal('undoAgentMemory'),
      profileId: profileId.unwrap(),
      sourceId: z.string().min(1).max(1024),
    })
    .strict(),
  z
    .object({
      kind: z.literal('checkInterruptedMemory'),
      profileId: profileId.unwrap(),
    })
    .strict(),
  z.object({
    kind: z.literal('decideInstruction'),
    askId: z.string().min(1).max(200),
    approve: z.boolean(),
  }),
  // Strict: the name and address are read from the stored request, so a window may not send them.
  z
    .object({
      kind: z.literal('decideMcpServerRequest'),
      requestId: z.string().min(1).max(200),
      approve: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('setDefaultApprovalMode'), mode: z.enum(['ask', 'auto']) }),
  /** slug becomes a directory name under provider-homes, hence isPathSegment. */
  z.object({
    kind: z.literal('createAgent'),
    slug: agentSlug,
    displayName: agentDisplayName.nullable(),
    provider: providerSchema.nullable(),
    asAService: z.literal(true).optional(),
    connectionId: z.string().optional(),
    model: z.string().optional(),
    effort: z.string().optional(),
  }),
]) satisfies z.ZodType<RuntimeCommand>
