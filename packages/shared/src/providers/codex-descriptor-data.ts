import { CODEX_CAPABILITIES } from './codex-capabilities'

export const CODEX_DESCRIPTOR_DATA = {
  defaultModelByName: null,
  apiKey: { spendsToken: false },
  words: {
    interruptActionSummary: 'every command that turn started, even one it left running',
    providerChoice: "'codex' runs the conversation through Codex.",
    interruptSummary:
      'the command that turn ran last ends with it unless it has used another tool since, and its other commands keep running',
    stopForWords: {
      beforeName: 'The command ',
      afterName:
        ' ran last in that turn ends with it unless it has used another tool since, and its other commands keep running.',
    },
    loginRefusal: {
      key: 'its turn failed because the API key its Codex conversation was started with was refused, so a person needs to check or replace that key under “API key” on the Codex card in Providers',
      signIn:
        'its turn failed because Codex refused the sign-in its conversation was started with, so a person needs to sign its Codex profile in again',
      signInAfterReopen:
        'its turn failed because Codex refused the sign-in its conversation was started with, its profile having been signed in to another account since',
      notReopened: '',
    },
  },
  debugOnly: false,
  nativeSkills: true,
  nativePlugins: true,
  nativeMemory: true,
  nativeArchive: true,
  credential: 'profile-or-key',
  instructionPlacement: 'native-file',
  ownNotesPlacement: 'first-lead',
  connectionKind: 'standard',
  connections: {
    contractVersion: 1,
    authMethods: ['sign-in', 'api-key'],
    additionalConnections: false,
  },
  capabilities: Object.freeze(CODEX_CAPABILITIES),
  programName: 'Codex',
  signIn: {
    profileScoped: true,
    accountIsSignIn: true,
    changeWords: 'its profile has been signed in to another account since',
    manualProbe: false,
    manualProbeSuccess: undefined,
  },
  skillReminderPrefix: '',
  usageWindows: ['weekly'],
  commandPrefix: '$',
  approval: {
    autoNote: '⚠ approvals: Auto — nothing is asked · sandbox OFF',
    grantReach: 'writes',
    protections: {
      ask: ['the-card-before-an-act', 'the-sandbox-around-an-act'],
      auto: [],
    },
  },
  limitClearsOnSignInChange: false,
  limitLines: {
    // A wall by the same measure: Codex stopped answering and named when it starts again.
    phrases: [{ phrase: 'has reached its spend control', standing: 'stopped' }],
    // ` on the GPT-5.3-Codex-Spark limit`, then `95% of a 5-hour window used`.
    windowPatterns: [' on the (.+?) limit\\b', '\\d+% of (.+?) used'],
  },
  toolInstructionsInText: true,
  identityPreamble: true,
  contextPlacement: 'first-message',
} as const
