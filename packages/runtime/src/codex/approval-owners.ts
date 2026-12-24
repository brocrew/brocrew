import type { ExternalMcpReach } from '../external-mcp'
import type { ManagedPluginMcpServer } from '../managed-plugin-mcp'
import type { KeptToolApproval } from './kept-tool-approvals'

/** What a kept approval belongs to. A plugin's address lasts one launch, so its name stands for it. */
export type ApprovalOwner = Pick<KeptToolApproval, 'server' | 'url'>

export const pluginApprovalOwner = ({ name }: Pick<ManagedPluginMcpServer, 'name'>) =>
  ({ server: name, url: `plugin:${name}` }) satisfies ApprovalOwner

export function approvalOwners(
  externalMcp: ExternalMcpReach | undefined,
  plugins: readonly ManagedPluginMcpServer[] = [],
): readonly ApprovalOwner[] {
  return [
    ...(externalMcp?.servers ?? []).map(({ name, url }) => ({ server: name, url })),
    ...plugins.map(pluginApprovalOwner),
  ]
}

export const belongsTo = (approval: KeptToolApproval, owner: ApprovalOwner): boolean =>
  approval.server === owner.server && approval.url === owner.url

/** The owner's kept tools, as its entry in Codex's configuration carries them. */
export function keptToolsEntry(kept: readonly KeptToolApproval[], owner: ApprovalOwner) {
  const always = kept.filter((approval) => belongsTo(approval, owner))
  return always.length === 0
    ? {}
    : { tools: Object.fromEntries(always.map(({ tool }) => [tool, { approval_mode: 'approve' }])) }
}
