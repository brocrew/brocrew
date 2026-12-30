import { CLAUDE_CAPABILITIES } from './claude-capabilities'

export const CLAUDE_DESCRIPTOR_DATA = {
  defaultModelByName: { model: 'default', effort: 'medium' },
  assistantModelByName: { model: 'sonnet', effort: 'low' },
  apiKey: { spendsToken: true },
  words: {
    interruptActionSummary:
      'the command it is waiting on, while work it sent to the background keeps running',
    providerChoice: "'claude' runs the conversation through Claude.",
    interruptSummary:
      'the command that turn is waiting on ends with it, and work it sent to the background keeps running',
    stopForWords: {
      beforeName: 'The command that turn is waiting on ends with it, and anything ',
      afterName: ' sent to the background keeps running.',
    },
    loginRefusal: {
      key: 'its turn failed because Claude refused the Anthropic API key its conversation was started with, so a person needs to check or replace that key under “API key” on the Claude card in Providers',
      signIn:
        'its turn failed because Claude refused the login its conversation was started with, as it does when another Claude on this computer renews or switches the login',
      signInAfterReopen:
        'its turn failed because Claude refused the login its conversation was started with, as it does when another Claude on this computer renews or switches the login',
      notReopened: ', and its conversation has not been reopened since',
    },
  },
  debugOnly: false,
  ownNotesPlacement: 'profile-bundle',
  connectionKind: 'standard',
  connections: {
    contractVersion: 1,
    authMethods: ['sign-in', 'api-key'],
    additionalConnections: false,
  },
  capabilities: Object.freeze(CLAUDE_CAPABILITIES),
  programName: 'Claude Code',
  modelListStartsProgram: true,
  signIn: {
    changeReaches: 'every-life',
    changeWords: 'this computer has moved on to a different one since — a renewal counts',
    manualProbe: true,
    manualProbeSuccess: 'Claude sign-in works.',
  },
  skillReminderPrefix: 'brobot:',
  commandPrefix: '/',
  approval: {
    autoNote: '⚠ approvals: Auto — nothing is asked',
    grantReach: 'reads',
    conversationGrantEndsWithAPause: true,
  },
  limitClearsOnSignInChange: true,
  limitLines: { phrases: [], windowPatterns: [] },
  toolInstructionsInText: false,
  identityPreamble: false,
  contextPlacement: 'system-prompt',
} as const
