import type { ProviderConnectionCapabilities } from '../provider-capabilities'
import { OPENCODE_CAPABILITIES } from './opencode-capabilities'

/** Typed wide: a caller asks any provider whether it takes a sign-in, which this one does not. */
const CONNECTIONS: ProviderConnectionCapabilities = {
  contractVersion: 1,
  authMethods: ['none', 'api-key'],
  additionalConnections: false,
}

export const OPENCODE_DESCRIPTOR_DATA = {
  defaultModelByName: null,
  assistantModelByName: null,
  apiKey: { spendsToken: false },
  words: {
    interruptActionSummary: 'the command it is waiting on',
    providerChoice: "'opencode' runs the conversation through OpenCode.",
    interruptSummary: 'the command that turn is waiting on ends with it',
    stopForWords: {
      beforeName: 'The command ',
      afterName: ' was waiting on in that turn ends with it.',
    },
    loginRefusal: {
      key: 'its turn failed because the API key its OpenCode conversation was started with was refused, so a person needs to check or replace that key in Providers',
      signIn: 'its turn failed because its OpenCode model server refused the connection',
      signInAfterReopen: 'its turn failed because its OpenCode model server refused the connection',
      notReopened: '',
    },
  },
  debugOnly: false,
  notPublicYet: true,
  ownNotesPlacement: 'profile-bundle',
  connectionKind: 'standard',
  connections: CONNECTIONS,
  capabilities: Object.freeze(OPENCODE_CAPABILITIES),
  programName: 'OpenCode',
  modelListStartsProgram: false,
  signIn: {
    changeReaches: 'lives-on-the-sign-in',
    changeWords: 'its connection has changed since',
    manualProbe: false,
    manualProbeSuccess: undefined,
  },
  skillReminderPrefix: '',
  commandPrefix: '/',
  approval: {
    autoNote: '⚠ approvals: Auto — nothing is asked',
    grantReach: 'reads',
  },
  limitClearsOnSignInChange: false,
  limitLines: { phrases: [], windowPatterns: [] },
  toolInstructionsInText: false,
  identityPreamble: false,
  contextPlacement: 'system-prompt',
} as const
