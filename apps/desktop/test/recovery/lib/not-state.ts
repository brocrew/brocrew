import { PROVIDER_HOMES_DIRNAME } from '../../../src/main/profiles'
import {
  BACKUPS_DIRNAME,
  DATABASE_FILE,
  RECOVERY_DIRNAME,
  familyOf,
} from '../../../src/main/recovery/layout'

interface NotState {
  /** A top-level name; `*` stands for any run of characters. */
  readonly name: string
  readonly why: string
}

export const NOT_STATE: readonly NotState[] = [
  {
    name: 'themes',
    why: "A hidden launch's themes library, which a database restore must not rewind.",
  },
  {
    name: 'test-start',
    why: 'The program a test start puts ahead of the keychain, which each such start writes again.',
  },
  ...familyOf(DATABASE_FILE).map((name) => ({
    name,
    why: 'The database itself, which a checkpoint copies on its own.',
  })),
  {
    name: 'exports',
    why: "The person's own exported conversations, which a restore must not rewind.",
  },
  {
    name: 'brobot-workspace',
    why: "The agents' default working folder and the person's files in it, which a restore must not rewind.",
  },
  {
    name: 'worker-output',
    why: "A person's results written for parallel pieces, which a restore must not rewind.",
  },
  {
    name: 'resources',
    why:
      'Files kept for pieces of work, named by their content and never changed, so an older ' +
      'database still finds its bytes.',
  },
  {
    // The folder's name is spelled only in its own module.
    name: PROVIDER_HOMES_DIRNAME,
    why: "Each provider's own folders, which hold its sign-in and its own transcripts; never copied or restored.",
  },
  {
    name: 'api-keys.json*',
    why: 'The API keys a person saved, kept in this one file and never copied; a restore leaves them as they are.',
  },
  {
    name: 'provider-accounts.json',
    why:
      'The provider account this computer was last signed in to, with its email, which is kept in ' +
      'this one file and never copied; the next conversation on it names it again.',
  },
  {
    name: 'turns-the-app-cut.json',
    why:
      'The turns that were cut while they ran, and what the app did about each: about those runs, ' +
      'not the data; never copied or restored.',
  },
  {
    name: 'logs',
    why: "The app's log file and its one older copy: about the runs that wrote them, not the data.",
  },
  {
    name: 'folder-transfers',
    why: 'Transfer archives and cleanup receipts stay current across database restores.',
  },
  {
    name: 'received-folders',
    why: "Completed folder copies are the person's files and stay in place across restores.",
  },
  { name: 'updates', why: 'Downloaded updates and their private staging files, not state.' },
  { name: 'one-host.sock', why: 'The live socket that reports whether this workspace is open.' },
  { name: BACKUPS_DIRNAME, why: "The workspace's own recovery copies." },
  {
    name: RECOVERY_DIRNAME,
    why: 'The records of a restore or a return, and the database a restore set aside.',
  },
]
