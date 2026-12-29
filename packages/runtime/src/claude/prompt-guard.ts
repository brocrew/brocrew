import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { isAutoApprove, type ApprovalMode } from '../runtime'
import { isRecord } from '../wire-values'
import { USER_INPUT_TOOLS, WHY_THIS_GUARD_ASKS } from './claude-requests'

function decided(permissionDecision: 'ask' | 'allow', permissionDecisionReason: string) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision,
      permissionDecisionReason,
    },
  } as const
}

/** What BroCrew decides before Claude Code does; every other tool is left to Claude Code. */
export function promptGuardHooks(
  effectiveMode: () => ApprovalMode,
  railsGateThis: (toolName: string) => boolean,
  filesToAskFor: (input: Record<string, unknown>) => Promise<readonly string[]>,
): { PreToolUse: NonNullable<NonNullable<Options['hooks']>['PreToolUse']> } {
  return {
    PreToolUse: [
      {
        hooks: [
          async (input) => {
            if (input.hook_event_name !== 'PreToolUse') return { continue: true }

            if (USER_INPUT_TOOLS.has(input.tool_name))
              return decided('ask', WHY_THIS_GUARD_ASKS.questions)

            if (!railsGateThis(input.tool_name)) return { continue: true }

            const asks =
              !isAutoApprove({ approvalMode: effectiveMode() }) &&
              isRecord(input.tool_input) &&
              (await filesToAskFor(input.tool_input)).length > 0
            return asks
              ? decided('ask', WHY_THIS_GUARD_ASKS.files)
              : decided('allow', 'BroCrew gates its own tools with rails, not with a card')
          },
        ],
      },
    ],
  }
}
