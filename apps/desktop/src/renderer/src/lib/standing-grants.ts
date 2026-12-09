import { grantRulesSaid } from './permission-offer'
import type { TranscriptItem } from './transcript'

/** Names no verb: a summary listing some would read as the full list. */
export const ANOTHER_CALLER_IS_ON_IT =
  'There is another caller on this conversation — usually an agent.'

export const ANOTHER_CALLER_MAY_REACH_IN =
  'Other agents can message or stop it. You can still send messages. Only you approve actions.'

/**
 * Not "always allowed": blanketGrants has no lifetime, and conversation grants may be asked again.
 */
export const NOT_ASKED_AGAIN = 'not asked again'

export const HOW_THESE_GRANTS_END =
  'These run with any input without asking here. BroCrew can’t undo them. ' +
  'Conversation-only approvals may ask again later. “Always allow” stays saved.'

/** `listedAs`: blanketGrants names of whole-tool rules, which notKeptHere drops from its list. */
export interface KeptHere {
  readonly said: string
  readonly file: string | null
  readonly listedAs: readonly string[]
}

/** Built from the loaded transcript only, so an empty list does not mean nothing was kept. */
export function keptInThisConversation(items: readonly TranscriptItem[]): KeptHere[] {
  const kept: KeptHere[] = []
  for (const item of items) {
    if (item.kind !== 'permission' || item.outcome !== 'allow_always') continue
    const grants = item.request.scope.grants
    const rules = grants?.allow_always ?? []
    const said =
      rules.length === 0
        ? // Not the bare action: in Info's row that would read as the whole tool.
          `the provider’s rule for ${item.request.action} (unnamed on its card)`
        : grantRulesSaid(rules, item.request.scope.cwd)
    const file = grants?.alwaysFile ?? null
    const listedAs = rules.flatMap((rule) => {
      if (rule.kind !== 'tool' || rule.content !== undefined) return []
      const identity = rule.listedAs ?? (rule.server === undefined ? rule.tool : undefined)
      return identity === undefined ? [] : [identity]
    })
    const index = kept.findIndex((one) => one.said === said && one.file === file)
    const previous = kept[index]
    if (previous === undefined) kept.push({ said, file, listedAs })
    else kept[index] = { ...previous, listedAs: [...new Set([...previous.listedAs, ...listedAs])] }
  }
  return kept
}

export function notKeptHere(blanketGrants: readonly string[], kept: readonly KeptHere[]): string[] {
  return blanketGrants.filter((name) => !kept.some((one) => one.listedAs.includes(name)))
}

export const KEPT_BEYOND_THIS_CONVERSATION = 'kept beyond this conversation'

export const KEPT_BEYOND_IT_SAYS =
  '“Always allow” skips prompts for covered actions when a later conversation applies that file. ' +
  'Provider checks still apply. BroCrew can’t undo them. Loaded history only.'

export function keptAndWhere(kept: KeptHere): string {
  return kept.file === null ? kept.said : `${kept.said} — in ${kept.file}`
}
