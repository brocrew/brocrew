import type { ServerTarget } from '@brobot2/shared'
import type { ServerRulesRequest } from '@brobot2/shared/remote-server'
import { RULES_AFTER_THE_UPDATE } from '../../shared/kept-rule-words'
import type { KeptRuleRemoved, KeptRulesFile } from '../../shared/runtime-ipc'
import { askAgentHost, NoAnswer } from './ask'
import type { SshSeams } from './ssh'

/** What an agent host that can't tell its kept rules says to being asked. */
const KNOWS_NO_RULES = 'usage: server.mjs'

/** Asks in a program of its own, so finding the rules holds up no turn on the server. */
async function askRules<T>(of: ServerTarget, op: string, args: unknown, ssh: SshSeams): Promise<T> {
  try {
    return await askAgentHost<T>(of.host, of.connection, op, args, ssh, undefined, 30_000, 'rules')
  } catch (error) {
    if (error instanceof NoAnswer && error.said.startsWith(KNOWS_NO_RULES)) {
      throw new Error(RULES_AFTER_THE_UPDATE, { cause: error })
    }
    throw error
  }
}

/** The rules kept on a server; `folders` are those its conversations worked in. */
export function serverRules(of: ServerTarget, folders: readonly string[], ssh: SshSeams = {}) {
  const request = { provider: of.provider, folders } as ServerRulesRequest
  return {
    read: () => askRules<KeptRulesFile[]>(of, 'keptRules', request, ssh),
    /** Without an answer the rule may be gone all the same, so that is said apart from a refusal. */
    remove: (rule: { readonly file: string; readonly kept: string }): Promise<KeptRuleRemoved> =>
      askRules<KeptRuleRemoved>(of, 'removeKeptRule', { ...request, ...rule }, ssh).catch(
        (error: Error) => ({ removed: false, why: error.message, unanswered: true }),
      ),
  }
}
