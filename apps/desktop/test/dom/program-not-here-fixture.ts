import type { ProviderVersion } from '../../src/shared/runtime-ipc'

/** What the version read says of a program that is not installed on this computer. */
export const PROGRAM_NOT_HERE: ProviderVersion = {
  version: null,
  reason: 'No fictional installed program.',
  program: {
    standing: 'missing',
    from: null,
    path: null,
    version: null,
    tested: null,
    said: 'No fictional Claude Code on this computer.',
    help: null,
    update: null,
    others: [],
    updatedFrom: null,
  },
}
