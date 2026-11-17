import type { Provider } from '@brobot2/shared'
import type { AppDatabase, AppStatement } from '../lifecycle/connection'
import type {
  AgentIdentity,
  AgentIdentityName,
  IdentityCreator,
  NewAgent,
} from '../../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, seededProviderFor } from '../../../../shared/runtime-ipc'
import { aNameForANewAgent } from '../../../../shared/human-names'
import { NONE_STARTED, type StartedOn } from '../../../../shared/agent-roster'
import {
  CAPABILITY_FIELDS,
  DEFAULT_CAPABILITIES,
  capabilityField,
  type CapabilityField,
  type CapabilityKey,
  type CapabilityOrigins,
  type ProfileCapabilities,
} from '../../../../shared/capabilities'
import { parseProvider } from '../../../db/session-store-parts/model-choice-storage'
import {
  agentIdentityRowId,
  foldProfileName,
  identityCreatorColumn,
  readIdentityCreator,
} from './identity'
import type { createSqliteIdentityStatements, IdentityRow } from './identity-statements'
import type { createSqliteMcpServers } from './mcp-servers'
import { createSqliteIdentityPreferences } from './identity-preferences'
import type { IdentityDirectoryStore } from './store-operations'

function parseBound(stored: number | null, fallback: number): number {
  if (stored === null) return fallback
  return Number.isInteger(stored) && stored >= 0 ? stored : 0
}

interface CapabilityRow {
  max_depth: number | null
  can_message: string | null
  can_assign_work: string | null
  can_create_agents: string | null
  can_write_rules: string | null
}

function parseChoice<K extends ChoiceKey>(key: K, stored: string | null): ProfileCapabilities[K] {
  const field = capabilityField(key) as unknown as CapabilityField<K>
  if (stored === null) return field.ruled
  const words: readonly string[] = field.vocabulary ?? []
  return words.includes(stored) ? (stored as ProfileCapabilities[K]) : field.narrowest
}

type ChoiceKey = {
  [K in CapabilityKey]: ProfileCapabilities[K] extends string ? K : never
}[CapabilityKey]

export function createSqliteIdentityDirectory(
  db: AppDatabase,
  spawnSql: ReturnType<typeof createSqliteIdentityStatements>,
  externalMcpStore: Pick<
    ReturnType<typeof createSqliteMcpServers>,
    'grantedServerIds' | 'replaceGrants'
  >,
  methodChangeStore: { hasPending(rowId: string): boolean },
  memoryRecoveryStore: { hasPending(rowId: string): boolean },
  now: () => number,
  random: () => number,
  blankToNull: (value: string | null | undefined) => string | null,
) {
  let reconciliationNames: AppStatement | undefined
  const readCapabilities = (rowId: string): ProfileCapabilities | null => {
    const row = spawnSql().readCapabilities.get(rowId) as CapabilityRow | undefined
    if (row === undefined) return null
    return {
      maxDepth: parseBound(row.max_depth, DEFAULT_CAPABILITIES.maxDepth),
      canMessage: parseChoice('canMessage', row.can_message),
      canAssignWork: parseChoice('canAssignWork', row.can_assign_work),
      canCreateAgents: parseChoice('canCreateAgents', row.can_create_agents),
      canWriteRules: parseChoice('canWriteRules', row.can_write_rules),
    }
  }

  const identityFrom = (row: IdentityRow): AgentIdentity => {
    const capabilities = readCapabilities(row.id) ?? DEFAULT_CAPABILITIES
    const chosen = Object.fromEntries(
      CAPABILITY_FIELDS.map((field) => [
        field.key,
        row[field.column] === null ? 'default' : 'chosen',
      ]),
    ) as CapabilityOrigins
    return {
      id: row.id,
      slug: row.slug,
      displayName: row.display_name,
      createdAt: row.created_at,
      createdBy: readIdentityCreator(row.created_by),
      capabilities,
      chosen,
      provider: parseProvider(row.provider),
      externalMcpServerIds: externalMcpStore.grantedServerIds(row.id),
    }
  }

  type SaidAtCreation = {
    displayName: string | null
    provider: Provider | null
  }

  const nameForANewIdentity = (profileSlug: string): string | null => {
    const folded = foldProfileName(profileSlug)
    if (folded === DEFAULT_PROFILE_ID) return null
    if (spawnSql().identityBySlug.get(folded) !== undefined) return null
    const rows = spawnSql().namesInUse.all() as { slug: string; displayName: string | null }[]
    const taken: string[] = []
    for (const row of rows) {
      taken.push(row.slug)
      if (row.displayName !== null) taken.push(row.displayName)
    }
    return aNameForANewAgent(taken, random)
  }

  const writeIdentityRow = (
    profileSlug: string,
    at: number,
    said: SaidAtCreation,
    broughtIntoBeingBy: IdentityCreator | null,
  ): void => {
    spawnSql().ensureIdentityRow.run(
      agentIdentityRowId(profileSlug),
      foldProfileName(profileSlug),
      said.displayName,
      said.provider,
      at,
      broughtIntoBeingBy === null ? null : identityCreatorColumn(broughtIntoBeingBy),
    )
  }

  const identityPreferences = createSqliteIdentityPreferences(db, spawnSql, blankToNull)

  const createAgentIdentityTx = db.transaction(
    (
      said: NewAgent,
      at: number,
      broughtIntoBeingBy: IdentityCreator | null,
    ): AgentIdentity | null => {
      const slug = foldProfileName(said.slug)
      if (spawnSql().identityBySlug.get(slug) !== undefined) return null
      writeIdentityRow(
        slug,
        at,
        {
          displayName: blankToNull(said.displayName) ?? nameForANewIdentity(slug),
          provider: said.provider,
        },
        broughtIntoBeingBy,
      )
      return identityFrom(spawnSql().identityBySlug.get(slug) as IdentityRow)
    },
  )

  const identityRowFor = (profileSlug: string, at: number): string => {
    writeIdentityRow(
      profileSlug,
      at,
      {
        displayName: nameForANewIdentity(profileSlug),
        provider: seededProviderFor(profileSlug),
      },
      { by: 'this-app' },
    )
    return agentIdentityRowId(profileSlug)
  }

  const operations: IdentityDirectoryStore = {
    identityOf(sessionId) {
      const row = spawnSql().identityOfSession.get(sessionId) as
        { profile_slug: string } | undefined
      return row === undefined ? null : { profileSlug: row.profile_slug }
    },
    capabilitiesOf(profileSlug) {
      return readCapabilities(agentIdentityRowId(profileSlug))
    },
    agentIdentityNameById(id) {
      return (spawnSql().identityNameById.get(id) as AgentIdentityName | undefined) ?? null
    },
    agentIdentities() {
      return (spawnSql().listIdentities.all() as IdentityRow[]).map(identityFrom)
    },
    reconciliationNames(conversations) {
      if (conversations.length === 0) return []
      reconciliationNames ??= db.prepare(
        `SELECT s.id AS conversation, identity.id, identity.slug,
                identity.display_name AS displayName
           FROM provider_session s
           JOIN agent_identity identity ON identity.id = s.agent_identity_id
          WHERE s.id IN (SELECT value FROM json_each(?))`,
      )
      return reconciliationNames.all(JSON.stringify(conversations)) as (AgentIdentityName & {
        conversation: string
      })[]
    },
    createAgentIdentity(said, broughtIntoBeingBy) {
      return createAgentIdentityTx(said, now(), broughtIntoBeingBy)
    },
    conversationsPerIdentity() {
      const rows = spawnSql().conversationsPerIdentity.all() as {
        identity: string
        provider: string
        conversations: number
        started: number
      }[]
      const byIdentity = new Map<string, { conversations: number; startedOn: StartedOn }>()
      for (const row of rows) {
        const was = byIdentity.get(row.identity) ?? { conversations: 0, startedOn: NONE_STARTED }
        const provider = parseProvider(row.provider)
        byIdentity.set(row.identity, {
          conversations: was.conversations + row.conversations,
          startedOn:
            provider === null
              ? was.startedOn
              : { ...was.startedOn, [provider]: was.startedOn[provider] + row.started },
        })
      }
      return [...byIdentity].map(([identityId, one]) => ({ identityId, ...one }))
    },
    removeAgentIdentity(profileSlug) {
      return db.transaction(() => {
        const rowId = agentIdentityRowId(profileSlug)
        if (methodChangeStore.hasPending(rowId) || memoryRecoveryStore.hasPending(rowId))
          return false
        return spawnSql().deleteIdentity.run(rowId).changes > 0
      })()
    },
    setCapabilities(profileSlug, edit, externalMcpServerIds) {
      const rowId = agentIdentityRowId(profileSlug)
      const row = spawnSql().readCapabilities.get(rowId) as CapabilityRow | undefined
      if (row === undefined) return false
      const written: Record<CapabilityKey, string | number | null> = {
        maxDepth: edit.maxDepth === undefined ? row.max_depth : edit.maxDepth,
        canMessage: edit.canMessage === undefined ? row.can_message : edit.canMessage,
        canAssignWork: edit.canAssignWork === undefined ? row.can_assign_work : edit.canAssignWork,
        canCreateAgents:
          edit.canCreateAgents === undefined ? row.can_create_agents : edit.canCreateAgents,
        canWriteRules: edit.canWriteRules === undefined ? row.can_write_rules : edit.canWriteRules,
      }
      db.transaction(() => {
        spawnSql().writeCapabilities.run(
          ...CAPABILITY_FIELDS.map((field) => written[field.key]),
          rowId,
        )
        if (externalMcpServerIds === undefined) return
        externalMcpStore.replaceGrants(profileSlug, externalMcpServerIds)
      })()
      return true
    },
    spawnPolicy() {
      const row = spawnSql().readPolicy.get() as { spawning_enabled: number } | undefined
      return { spawningEnabled: row !== undefined && row.spawning_enabled === 1 }
    },
    setSpawningEnabled(enabled) {
      spawnSql().writePolicy.run(enabled ? 1 : 0, now())
    },
    defaultApprovalModeChosen() {
      const row = spawnSql().readApprovalDefault.get() as
        { default_approval_mode: string | null } | undefined
      return row?.default_approval_mode === 'ask' || row?.default_approval_mode === 'auto'
    },
    defaultApprovalMode() {
      const row = spawnSql().readApprovalDefault.get() as
        { default_approval_mode: string | null } | undefined
      return row?.default_approval_mode === 'auto' ? 'auto' : 'ask'
    },
    setDefaultApprovalMode(mode) {
      spawnSql().writeApprovalDefault.run(mode)
    },
    parentOf(sessionId) {
      const row = spawnSql().readParent.get(sessionId) as
        { parent_session_id: string | null } | undefined
      return row?.parent_session_id ?? null
    },
    ancestorsOf(sessionId) {
      const rows = spawnSql().ancestors.all(sessionId, sessionId) as { id: string }[]
      return rows.map((row) => row.id)
    },
  }

  return { operations, preferences: identityPreferences, identityRowFor }
}
