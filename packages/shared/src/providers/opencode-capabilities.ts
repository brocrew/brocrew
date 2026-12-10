import type { ProviderCapabilities } from '../provider-capabilities'

/**
 * What the OpenCode adapter can do, against OpenCode 2.4.5 over ACP. See
 * `../provider-capabilities.ts` for the rule.
 */
export const OPENCODE_CAPABILITIES: ProviderCapabilities = {
  mark: { state: 'available', kind: 'letter' },
  loginRenewalMessage: {
    state: 'absent',
    reason: 'There is no login to renew.',
    checkedAgainst: 'An OpenCode connection is a server address or an API key.',
  },
  planMode: { state: 'available', note: 'OpenCode’s plan mode blocks edits.' },
  thinking: { state: 'available' },
  subAgents: { state: 'unwired', reason: 'OpenCode sub-agents aren’t shown.' },
  requestCompaction: { state: 'available', note: 'OpenCode compacts without instructions.' },
  rewind: { state: 'unwired', reason: 'Reverting changes isn’t available in BroCrew.' },
  signIn: { state: 'unwired', reason: 'Add a server address or an API key instead.' },
  reprovisionAuth: {
    state: 'absent',
    reason: 'There is no sign-in to copy.',
    checkedAgainst: 'An OpenCode connection is a server address or an API key.',
  },
  homeCredential: {
    state: 'absent',
    reason: 'The profile folder holds no sign-in.',
    checkedAgainst: 'The OpenCode profile folder this app prepares.',
  },
  ultracode: {
    state: 'absent',
    reason: 'OpenCode has no such switch.',
    checkedAgainst: 'The ACP session options of OpenCode 2.4.5.',
  },
  agentCommands: { state: 'available' },
  childInput: { state: 'unwired', reason: 'OpenCode sub-agents aren’t shown.' },
  commandOutput: { state: 'unwired', reason: 'Live command output isn’t shown for OpenCode.' },
  backgroundCommandOutput: {
    state: 'unwired',
    reason: 'Background output isn’t shown for OpenCode.',
  },
  approvals: {
    state: 'available',
    note: 'In Ask, OpenCode asks before edits, commands, web fetches and other servers’ tools. In Auto, nothing is asked.',
  },
  externalMcpServers: {
    state: 'available',
    note: 'A server this agent may use is passed to OpenCode.',
  },
  turnProvenance: {
    state: 'absent',
    reason: 'OpenCode has no field for who wrote a message.',
    checkedAgainst: 'The ACP `session/prompt` request of OpenCode 2.4.5.',
  },
  /** OpenCode starts a run of its own when background work ends, and ACP never says it ended. */
  backgroundWake: {
    state: 'unwired',
    reason: 'BroCrew can’t follow a run OpenCode starts when background work ends.',
  },
}
