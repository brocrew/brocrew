import type { RestoreRule } from './contract'

export interface AppStateFile {
  readonly name: string
  readonly kind?: 'tree'
  readonly restore: RestoreRule
  /** A copy's record leaves it out, so that a version which does not know it offers the copy. */
  readonly unlisted?: true
  readonly why: string
}

export const APP_STATE_FILES: readonly AppStateFile[] = [
  {
    name: 'skills',
    kind: 'tree',
    restore: 'with-the-database',
    why: 'The shared writable skill folders, including their supporting files.',
  },
  {
    name: 'skills-off',
    kind: 'tree',
    restore: 'with-the-database',
    why: 'Shared skills turned off, kept whole so they can be turned on again.',
  },
  {
    name: 'skills-conversion.json',
    restore: 'with-the-database',
    why: 'Import receipts prevent later launches from overwriting edits or recreating deletions.',
  },
  {
    name: 'transcript-retention.json',
    restore: 'kept-current',
    why: 'Tells an earlier version to keep every transcript, which a database restore must not rewind.',
  },
  {
    name: 'active-theme.json',
    restore: 'kept-current',
    why: "The workspace's current theme, which a database restore must not rewind.",
  },
  {
    name: 'dock-label.json',
    restore: 'kept-current',
    why: "The workspace's name and colour on the Dock icon, a choice a database restore must not rewind.",
  },
  {
    name: 'drafts.json',
    restore: 'with-the-database',
    why: 'Its unsent drafts name conversations in the database.',
  },
  {
    name: 'archived.json',
    restore: 'with-the-database',
    why: 'The conversations a person archived, named by their rows in the database.',
  },
  {
    name: 'assistant.json',
    restore: 'with-the-database',
    unlisted: true,
    why: 'The conversation the person chose as their assistant, named by its row in the database.',
  },
  {
    name: 'sign-in-changes.json',
    restore: 'kept-current',
    why:
      "When this computer's sign-ins last changed is a fact about now; an older copy would let " +
      'usage figures from an earlier account count as current.',
  },
  {
    name: 'provider-usage.json',
    restore: 'kept-current',
    why:
      "Each provider account's usage as last reported, read again at the next turn; an older " +
      'copy would show stale usage as current.',
  },
  {
    name: 'schedule-attempts.json',
    restore: 'kept-current',
    why:
      'The starts this app already made for scheduled jobs, and the notices it already handed ' +
      'over, are facts about what it did; an older copy would make a start, or tell a ' +
      'conversation, a second time.',
  },
  {
    name: 'profile-execution.json',
    restore: 'with-the-database',
    why:
      "Each profile's service conversation or normal worker pools, named by their rows in " +
      'the database.',
  },
  {
    name: 'pause.json',
    restore: 'kept-current',
    why:
      "The person's Pause over every conversation is a choice about now; an older copy would " +
      'lift a pause they set, or pause work they had resumed.',
  },
  {
    name: 'left-on-servers.json',
    restore: 'kept-current',
    why:
      'Where a deleted conversation may still run on a server that is away; an older copy would ' +
      'forget one that is still to be closed there.',
  },
  {
    name: 'speaking.json',
    restore: 'kept-current',
    why:
      'Which of the plugins installed here speak, and which agents spoke through before there was ' +
      'a choice, are facts about now.',
  },
  {
    name: 'logging.json',
    restore: 'kept-current',
    why: 'The Debug mode choice for this workspace, which a database restore must not rewind.',
  },
  {
    name: 'workspace.json',
    restore: 'kept-current',
    why: "The workspace's name, which must stay the same as in this computer's list of workspaces.",
  },
  {
    name: 'update-settings.json',
    restore: 'kept-current',
    why: "A hidden launch's update settings, which belong to this app and not to the workspace's history.",
  },
  {
    name: 'workspaces.json',
    restore: 'kept-current',
    why: "A hidden launch's list of workspaces, which belongs to this app and not to the workspace's history.",
  },
]
