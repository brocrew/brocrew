import type { RuntimeEvent } from '../../events'
import type { ClaimedToolApproval } from '../external-mcp'

// Describe the claimed tool with the parameters Codex lists, in its order.
export function toolApprovalCall(
  approval: Pick<ClaimedToolApproval, 'serverName' | 'parameters' | 'listsTheWholeCall'>,
  tool: string,
): NonNullable<Extract<RuntimeEvent, { type: 'permission_request' }>['mcpToolCall']> {
  return {
    server: approval.serverName,
    tool,
    parameters: [...approval.parameters],
    ...(approval.listsTheWholeCall ? { listsTheWholeCall: true as const } : {}),
  }
}
