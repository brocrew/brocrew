import {
  addsNothing,
  ALLOW,
  ALLOW_FOR_THIS_CONVERSATION,
  ALWAYS_ALLOW,
  CANCEL_REQUEST,
  grantRulesInPlainWords,
  I_OPENED_IT,
  isAToolInWords,
  THE_AGENT,
} from './permission-offer'
import { heldApproval } from './held-provider-names'
import { nothingUnseen } from './text-as-it-is-sent'
import { serversAskOf } from './user-input-offer'
import type { Provider } from '../../../shared/runtime-ipc'
import type { PermissionOutcome, PermissionRequestEvent } from './transcript'

/**
 * The words of a permission question, on every surface and for every provider. A provider names
 * only the kind of action, in `asks`; where it cannot, the question keeps the provider's own words.
 */
const WANTS: Readonly<Record<NonNullable<PermissionRequestEvent['asks']>, string>> = {
  'run-a-command': 'run a command',
  'read-a-file': 'read a file',
  'write-a-file': 'write a file',
  'change-files': 'change files',
  'read-a-web-page': 'read a web page',
  'hand-over-files': 'hand over a file',
}

/** "BroBot wants to run a command", or null where nothing sure can be said. */
export function whatTheAgentWants(
  request: PermissionRequestEvent,
  who: string | null,
): string | null {
  // A server's own question isn't something the agent wants.
  if (request.mcpServerAsks !== undefined) return null
  const agent = who ?? THE_AGENT
  if (request.wantsTo !== undefined) return `${agent} wants to ${nothingUnseen(request.wantsTo)}`
  if (request.toolSaid !== undefined)
    return `${agent} wants to use a tool: ${nothingUnseen(request.toolSaid)}`
  if (request.mcpToolCall !== undefined)
    return `${agent} wants to use a tool of ${request.mcpToolCall.server}`
  if (request.asks === undefined) return null
  const { length } = request.scope.paths
  if (request.asks === 'hand-over-files' && length > 1)
    return `${agent} wants to hand over ${String(length)} files`
  return `${agent} wants to ${filesWanted(request.fileChanges ?? []) ?? WANTS[request.asks]}`
}

type FileChanges = NonNullable<PermissionRequestEvent['fileChanges']>

const DOES_TO_A_FILE: Readonly<Record<FileChanges[number]['status'], string>> = {
  added: 'make a new file',
  replaced: 'change a file',
  modified: 'change a file',
  deleted: 'delete a file',
  renamed: 'rename a file',
  touched: 'write a file',
}

/** What it wants to do to its files; null where the question names none. */
function filesWanted(files: FileChanges): string | null {
  const [first] = files
  if (first === undefined) return null
  if (files.length === 1) return DOES_TO_A_FILE[first.status]
  // A deletion is always said here: among many lines, the file's own name can be out of view.
  const stay = files.filter(({ status }) => status !== 'deleted')
  const deleted = files.length - stay.length
  if (stay.length === 0) return `delete ${String(deleted)} files`
  if (deleted > 0) return `${filesWanted(stay)!} and delete ${deleted === 1 ? 'one' : deleted}`
  return files.every(({ status }) => status === 'added')
    ? `make ${String(files.length)} new files`
    : `change ${String(files.length)} files`
}

/** What a file's lines don't say by themselves, or null. */
export function saidOfAFile(file: FileChanges[number]): string | null {
  const isEmpty = file.lines === ''
  if (file.status === 'added' && isEmpty) return 'An empty file.'
  if (file.takesItsPlace === true) return 'Replaces the file that is there.'
  if (file.status === 'replaced')
    return `Replaces the file that is there${isEmpty ? ' with an empty one' : ''}.`
  return file.everywhere === true ? 'Everywhere it stands in the file.' : null
}

/** The address and what is asked of the page, where the call surely sends nothing else. */
export function webPageOf(
  request: PermissionRequestEvent,
): { address: string; question: string } | null {
  if (request.asks !== 'read-a-web-page' || request.detailOmitted !== undefined) return null
  let call: unknown
  try {
    call = JSON.parse(request.detail)
  } catch {
    return null
  }
  if (typeof call !== 'object' || call === null || Object.keys(call).length !== 2) return null
  const { url, prompt } = call as { url?: unknown; prompt?: unknown }
  return typeof url === 'string' && typeof prompt === 'string'
    ? { address: url, question: prompt }
    : null
}

const LABELS: Readonly<Record<PermissionOutcome, string>> = {
  allow: 'Approve',
  allow_for_session: ALLOW_FOR_THIS_CONVERSATION,
  allow_all_for_session: '⚠ Allow all for this conversation',
  allow_always: ALWAYS_ALLOW,
  deny: 'Deny',
  cancel: 'Stop the agent',
}

export function answerLabel(outcome: PermissionOutcome, request: PermissionRequestEvent): string {
  const server = serversAskOf(request)
  if (outcome === 'allow' && server !== undefined)
    return server.opensALink === true ? I_OPENED_IT : ALLOW
  if (outcome === 'cancel' && request.cancelStopsNothing === true) return CANCEL_REQUEST
  if (outcome === 'allow_all_for_session' && request.mcpToolCall !== undefined)
    return ALLOW_FOR_THIS_CONVERSATION
  return LABELS[outcome]
}

/** The program that keeps such an answer stops when the agent is idle for a while. */
const ENDS_WITH_A_PAUSE = 'After a longer pause it asks again.'

type Rules = Parameters<typeof grantRulesInPlainWords>[0]

/** A tool's name alone could be read as this one call; the rule covers every one, whatever is in it. */
const everyTime = (rules: Rules): string =>
  rules.some(isAToolInWords) ? ', every time without asking' : ''

/** The whole tool the question is about, which it names itself. */
function widestRules({ mcpToolCall, action, scope, toolSaid }: PermissionRequestEvent): Rules {
  const whole = mcpToolCall
    ? { tool: mcpToolCall.tool, server: mcpToolCall.server }
    : { tool: action }
  return (
    scope.grants?.allow_all_for_session ?? [
      { kind: 'tool', ...whole, ...(toolSaid !== undefined && { said: toolSaid }) },
    ]
  )
}

export const whatTheWidestCovers = (request: PermissionRequestEvent): string =>
  grantRulesInPlainWords(widestRules(request)).join('; ')

/** The one line under an answer, or null where its label says it all. */
export function whatAPressDoes(
  outcome: PermissionOutcome,
  request: PermissionRequestEvent,
  who: string | null = null,
  provider: Provider | null = null,
): string | null {
  const { scope } = request
  const server = serversAskOf(request)
  const told = server === undefined ? null : `${server.name} is told `
  switch (outcome) {
    case 'allow':
      if (told !== null)
        return `${told}${server?.opensALink === true ? 'you opened its link' : 'yes'}.`
      return 'This once.'
    case 'deny':
      if (told !== null) return `${told}no.`
      return request.denyEndsTheTurn === true
        ? 'Not this time, and the agent stops.'
        : 'Not this time.'
    case 'cancel':
      return request.cancelStopsNothing === true ? 'The agent goes on.' : null
    case 'allow_for_session': {
      const granted = scope.grants?.allow_for_session ?? []
      const rules = grantRulesInPlainWords(granted, scope.cwd)
      const said = heldApproval(provider)
      const reach =
        rules.join('; ') ||
        (said?.conversationGrantOnFiles === 'the-same-files' ? sameFiles(request) : UNNAMED)
      const covers = `In this conversation${everyTime(granted)}: ${reach}.`
      return said?.conversationGrantEndsWithAPause ? `${covers} ${ENDS_WITH_A_PAUSE}` : covers
    }
    case 'allow_all_for_session': {
      const covers = `In this conversation${everyTime(widestRules(request))}: ${whatTheWidestCovers(request)}.`
      return request.mcpToolCall === undefined ? `${covers} ${ENDS_WITH_A_PAUSE}` : covers
    }
    case 'allow_always':
      return fromNowOn(request, who)
  }
}

const UNNAMED = 'what the provider’s rule covers'

/** A question that asks for a whole folder besides is about more than its files. */
function sameFiles({ kind, scope }: PermissionRequestEvent): string {
  if (kind !== 'file' || scope.grantRoot !== undefined) return UNNAMED
  const which = ['the same files', 'this file'][scope.paths.length] ?? 'these files'
  return `changing and deleting ${which}`
}

/** Whether a rule's start is all of the command above it; only the shell's quoting may differ. */
function isAll(prefix: readonly string[], command: string): boolean {
  const bare = (text: string) => text.replace(/["'\\\s]/g, '')
  return bare(prefix.join('')) === bare(command)
}

/** What Always allow lets through from now on; the file it is kept in stands under Details. */
function fromNowOn(request: PermissionRequestEvent, who: string | null): string {
  const { scope, detail } = request
  const { grants, cwd } = scope
  const rules = grants?.allow_always ?? []
  const kept = grantRulesInPlainWords(rules, cwd)
  // On Claude it also installs what the conversation's own grant would.
  const here = (grants?.allow_for_session ?? []).filter((rule) => !addsNothing(rule, cwd))
  const more = grantRulesInPlainWords(here, cwd).filter((rule) => !kept.includes(rule))
  const also = more.length === 0 ? '' : ` In this conversation also: ${more.join('; ')}.`
  const reach = kept.join('; ') || UNNAMED
  const forWhom = {
    'this-folder': ' in this folder',
    'this-agent': ` for ${who ?? 'this agent'}`,
    unsaid: '',
  }[grants?.alwaysFor ?? 'unsaid']
  if (rules.length > 0 && rules.every((rule) => rule.kind === 'command-prefix')) {
    const whole = rules.some((rule) => rule.kind === 'command-prefix' && isAll(rule.prefix, detail))
    return `From now on${forWhom}, ${whole ? 'this command, and any that starts with the whole of it' : reach}.${also}`
  }
  return `From now on${forWhom}${everyTime(rules)}: ${reach}.${also}`
}

export const TAKEN_BACK_IN_SETTINGS = 'Remove it in Settings → Providers.'
