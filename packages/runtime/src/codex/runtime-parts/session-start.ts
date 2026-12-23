import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { CodexTransport } from '../codex-transport'
import { agentGitHubEnv } from '../../internal/child-env'
import type { ConfigReadResponse } from '../protocol/v2/ConfigReadResponse'
import { probeCodexAuth } from '../auth-probe'
import { isRecord, readString } from '../../wire-values'

import type { ApprovalMode } from '../../runtime'
import { StartFailed } from '../../runtime'
import type { SessionRef } from '../../session-ref'
import type { AgentToolset } from '../../agent-tools'
import type { ExternalMcpReach } from '../../external-mcp'
import type { ManagedPluginMcpServer } from '../../managed-plugin-mcp'
import type { McpCallsInFlight } from '../external-mcp'
import type { AgentMcpLaunch } from '../../agent-mcp-http'
import { belongsTo, type ApprovalOwner } from '../approval-owners'
import type { keptToolApprovals } from '../kept-tool-approvals'
import { approvalProfileProblems, sandboxTypeOf, threadOpeningParams } from './request-params'

export async function enrolledGitHubShellOverrides(
  transport: CodexTransport,
  providerHome: string,
  cwd: string,
) {
  const github = agentGitHubEnv(providerHome)
  const keys = Object.keys(github)
  if (keys.length === 0) return

  const { config } = (await transport.request('config/read', { cwd })) as ConfigReadResponse
  const policy = config.shell_environment_policy
  if (!isRecord(policy)) return

  // The final allowlist runs after Codex sets the variables. Override only that allowlist.
  const filters = policy.filters
  if (isRecord(filters)) {
    if (!Object.values(filters).includes('include')) return
    return Object.fromEntries(
      keys.map((key) => {
        const matching = Object.keys(filters).find((pattern) => pattern.toUpperCase() === key)
        return [`shell_environment_policy.filters.${matching ?? key}`, 'include']
      }),
    ) as Record<string, string>
  }
  const include = policy.include_only
  if (!Array.isArray(include) || include.length === 0) return
  return { 'shell_environment_policy.include_only': [...new Set([...include, ...keys])] }
}

// Both fresh and resumed threads discover the current owned MCP toolset.
export function openingParams(
  opening: 'started' | 'resumed',
  targetRef: SessionRef | null,
  cwd: string,
  model: string | undefined,
  systemHint: string | undefined,
  approvalMode: ApprovalMode,
  agentTools: AgentToolset | undefined,
  externalMcp: ExternalMcpReach | undefined,
  kept: ReturnType<typeof keptToolApprovals>,
  workRoots: readonly string[],
  managedPluginMcp: readonly ManagedPluginMcpServer[] | undefined,
  coreMcp?: AgentMcpLaunch,
  rootMarker?: string,
) {
  return threadOpeningParams(
    {
      cwd,
      model,
      systemHint,
      approvalMode,
      externalMcp,
      kept,
      workRoots,
      managedPluginMcp,
      coreMcp,
      coreToolNames: agentTools?.tools.map((one) => one.name),
      rootMarker,
    },
    opening === 'started' ? null : targetRef!.sessionId,
  )
}

export function assertPromptingProfile(
  response: Record<string, unknown>,
  approvalMode: ApprovalMode,
): void {
  const problems = approvalProfileProblems(
    response['approvalsReviewer'],
    response['approvalPolicy'],
    sandboxTypeOf(response['sandbox']),
    approvalMode,
  )
  if (problems.length > 0) {
    throw new StartFailed(
      `codex did not honor the prompting approval profile: ${problems.join('; ')}`,
    )
  }
}

// Rehydrate only grants that still belong to something declared on this launch.
export function grantKeptTools(
  kept: ReturnType<typeof keptToolApprovals>,
  owners: readonly ApprovalOwner[],
  mcpCalls: McpCallsInFlight,
): void {
  for (const approval of kept) {
    if (owners.some((owner) => belongsTo(approval, owner)))
      mcpCalls.grant(approval.server, approval.tool)
  }
}

import { AuthUnavailableError, type AuthHealth } from '../../internal/auth'
import { createSpawnTransportFactory } from '../codex-transport'
import type { CodexFolderSignIn } from '../start'

export function assertAuthHealthy(
  providerHome: string,
  authHealth: ((providerHome: string) => AuthHealth) | undefined,
): void {
  if (!authHealth) return
  const health = authHealth(providerHome)
  if (!health.ok) {
    throw new AuthUnavailableError('codex', health.reason ?? 'managed Codex credential unavailable')
  }
}

const defaultTransport = createSpawnTransportFactory()

export { defaultTransport }

export async function logInWithCodexKey(
  transport: CodexTransport,
  apiKey: string,
  signIn: Pick<CodexFolderSignIn, 'answersOnAKey'> | undefined,
): Promise<void> {
  const response = await transport.request('account/login/start', { type: 'apiKey', apiKey })
  if (readString(response, 'type') !== 'apiKey')
    throw new AuthUnavailableError('codex', 'Codex did not accept the selected API-key mode')
  const state = await probeCodexAuth(transport)
  if (signIn?.answersOnAKey?.(state) !== true)
    throw new AuthUnavailableError('codex', 'Codex did not start with the selected API key')
}

/**
 * Codex looks above `cwd` for `AGENTS.md` only from a folder that holds a marker. The provider's home
 * marks the agent's own folder, so a file there counts in the folders the app chose inside it.
 */
export function agentInstructionsMarker(
  agentFolder: string | undefined,
  providerHome: string,
  cwd: string,
): string | undefined {
  return agentFolder !== undefined &&
    agentFolder !== cwd &&
    dirname(providerHome) === agentFolder &&
    existsSync(join(agentFolder, 'AGENTS.md'))
    ? basename(providerHome)
    : undefined
}
